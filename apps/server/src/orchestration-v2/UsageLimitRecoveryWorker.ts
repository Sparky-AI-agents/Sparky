import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import {
  CommandId,
  MessageId,
  type OrchestrationV2DomainEvent,
  type ProviderInstanceId,
  type RunId,
  type ServerProvider,
} from "@sparky/contracts";
import type { ReserveUsageLimitPercent } from "@sparky/contracts/settings";
import * as DueHint from "../scheduling/DueHint.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { forkParked } from "../serverActivation.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import { routineSpan } from "@sparky/shared/observability";
import { limitRecoveryCommand } from "./usageLimitRecovery.ts";
import { reserveHeldUntil, reserveWindow } from "./usageLimitReserve.ts";

// Events that can make a thread a candidate or change its command; streaming items cannot.
const affectsLimitRecovery = (event: OrchestrationV2DomainEvent) =>
  event.type.startsWith("thread.") ||
  event.type === "run.created" ||
  event.type === "run.updated" ||
  event.type === "runtime-request.updated" ||
  event.type.startsWith("provider-session.") ||
  (event.type === "turn-item.updated" && event.payload.type === "error");

const makeSweep = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const providers = Option.getOrUndefined(
    yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry),
  );
  const due = DueHint.make();
  yield* forkParked(
    Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
      affectsLimitRecovery(event) ? due.invalidate : Effect.void,
    ),
  );
  yield* forkParked(Stream.runForEach(settings.streamChanges, () => due.invalidate));
  if (providers !== undefined) {
    yield* forkParked(Stream.runForEach(providers.streamChanges, () => due.invalidate));
  }

  // When each account was seen to pass the kept share, per window. Held work is saved on its run.
  const tripped = new Map<ProviderInstanceId, ReadonlyMap<string, number>>();
  const pauseSent = new Set<RunId>();
  const bootMs = DateTime.toEpochMillis(yield* DateTime.now);
  let lastSignature = "";

  // Releases held work when a reading or the kept share changes, and pauses the turns that were
  // already running when their account reached the line.
  const reserveSweep = Effect.fn("UsageLimitRecoveryWorker.reserveSweep")(function* (
    accounts: ReadonlyArray<ServerProvider>,
    keepPercent: ReserveUsageLimitPercent,
    nowMs: number,
  ) {
    let wakeAt = Infinity;
    // The time bucket retries held work whose account has not reported since a restart.
    const state = [keepPercent, Math.floor(nowMs / 600_000)].map(String);
    for (const account of accounts) {
      const limits = account.usageLimits;
      if (!limits?.windows.length || limits.unavailable) continue;
      const over = limits.windows.filter(
        (window) =>
          keepPercent !== 0 &&
          window.usedPercent >= 100 - keepPercent &&
          Date.parse(window.resetsAt ?? "") > nowMs,
      );
      // Only a current reading stops a running turn.
      const current = nowMs - Date.parse(limits.checkedAt) <= 10 * 60_000;
      const before = tripped.get(account.instanceId);
      const since = new Map<string, number>();
      for (const window of over) {
        wakeAt = Math.min(wakeAt, Date.parse(window.resetsAt ?? ""));
        // An account already past the line on its first reading leaves later turns alone.
        const at =
          before?.get(window.id) ?? (current ? (before === undefined ? bootMs : nowMs) : undefined);
        if (at !== undefined) since.set(window.id, at);
      }
      tripped.set(account.instanceId, since);
      state.push(`${account.instanceId}=${over.map((window) => window.id).join()}`);
    }
    const signature = keepPercent === 0 ? "" : state.join(";");
    if (signature !== lastSignature) {
      lastSignature = signature;
      yield* orchestrator.resumeQueuedRuns;
    }
    if (!tripped.values().some((since) => since.size > 0)) return wakeAt;
    for (const thread of yield* projections.listActiveThreads(undefined, true)) {
      const records = yield* projections.getThreadRecords(thread.id, [
        "runs",
        "providerThreads",
        "providerSessions",
      ]);
      for (const run of records.runs) {
        if (run.status !== "running" || run.startedAt === null || pauseSent.has(run.id)) continue;
        const account = accounts.find((entry) => entry.instanceId === run.providerInstanceId);
        if (account === undefined) continue;
        const window = reserveWindow(account, keepPercent, run.modelSelection.model, nowMs);
        const since = window && tripped.get(account.instanceId)?.get(window.id);
        // A turn started after the line was reached is one the user sent past it.
        if (since === undefined || DateTime.toEpochMillis(run.startedAt) > since) continue;
        const providerThread = records.providerThreads.find(
          (entry) => entry.id === run.providerThreadId,
        );
        const session = records.providerSessions.find(
          (entry) => entry.id === providerThread?.providerSessionId,
        );
        // A turn the provider cannot resume keeps running; only new work waits for it.
        if (session?.capabilities.turns.supportsNativeResume === false) continue;
        pauseSent.add(run.id);
        yield* threads
          .dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(`reserve-pause:${run.id}`),
            messageId: MessageId.make(`reserve-pause:${run.id}`),
            threadId: thread.id,
            manualContinuationOfRunId: run.id,
            text: "Continue where you left off.",
            attachments: [],
            dispatchMode: { type: "restart_active", targetRunId: run.id },
            createdBy: "agent",
            creationSource: "server",
          })
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("orchestration-v2.usage-reserve.pause-failed", {
                threadId: thread.id,
                cause,
              }),
            ),
          );
      }
    }
    return wakeAt;
  });
  return Effect.fn("UsageLimitRecoveryWorker.sweep", { attributes: routineSpan })(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    if (yield* due.isIdle(nowMs)) return;
    const readVersion = yield* due.version;
    const preferences = yield* settings.getSettings;
    const candidates = yield* projections.getLimitRecoveryCandidates({
      now,
      autoResume: preferences.autoResumeLimitedThreads,
      snooze: preferences.snoozeLimitedThreads,
    });
    const accounts = providers ? yield* providers.getProviders : [];
    const reserveWakeAt = yield* reserveSweep(
      accounts,
      preferences.reserveUsageLimitPercent,
      nowMs,
    );
    let acted = false;
    for (const thread of candidates) {
      const command = limitRecoveryCommand(
        thread,
        preferences.autoResumeLimitedThreads,
        nowMs,
        preferences.snoozeLimitedThreads,
      );
      if (command === null) continue;
      // A reset limit does not resume a turn while the kept share still holds its account.
      if (
        command.type === "message.dispatch" &&
        reserveHeldUntil(
          accounts.find((account) => account.instanceId === thread.providerInstanceId),
          preferences.reserveUsageLimitPercent,
          thread.latestRunModel,
          nowMs,
        ) !== null
      ) {
        continue;
      }
      acted = true;
      yield* Effect.gen(function* () {
        if (command.type === "thread.metadata.update" && command.limitRecovery != null) {
          yield* orchestrator.autoArmLimitRecovery({
            commandId: command.commandId,
            threadId: command.threadId,
            limitRecovery: command.limitRecovery,
          });
        } else {
          yield* threads.dispatch(command);
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestration-v2.limit-recovery.dispatch-failed", {
            threadId: thread.id,
            cause,
          }),
        ),
      );
    }
    // A sweep that acted, or failed to, re-checks on the next tick.
    if (acted) return;
    const wakeAt = yield* projections.getLimitRecoveryWakeAt(now);
    yield* due.record(readVersion, Math.min(wakeAt ?? Infinity, reserveWakeAt), nowMs);
  });
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sweep = yield* makeSweep;
    const scheduler = yield* Scheduler.Scheduler;
    yield* scheduler.register("usage-limit-recovery", sweep());
  }),
);
