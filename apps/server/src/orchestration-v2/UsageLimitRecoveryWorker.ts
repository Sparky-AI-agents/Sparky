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
  type ThreadId,
} from "@sparky/contracts";
import type { ReserveUsageLimitPercent } from "@sparky/contracts/settings";
import { RESERVE_STOP_REASON, reserveUsageLimitResetAt } from "@sparky/shared/usageLimitReserve";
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

  // In-memory reserve state: accounts at the line, and the turns this worker paused for them.
  // A restart forgets both, so turns it had paused wait for the user's Continue.
  const atLine = new Set<ProviderInstanceId>();
  const paused = new Map<
    ThreadId,
    { readonly runId: RunId; readonly instanceId: ProviderInstanceId }
  >();
  let seeded = false;

  const liveThreadsOn = Effect.fn("UsageLimitRecoveryWorker.liveThreadsOn")(function* (
    instanceId: ProviderInstanceId,
  ) {
    const found: Array<{
      readonly threadId: ThreadId;
      readonly activeRunId: RunId | null;
    }> = [];
    for (const entry of yield* projections.listActiveThreads(undefined, true)) {
      const shell = yield* projections.getThreadShell(entry.id);
      if (shell?.providerInstanceId === instanceId) {
        found.push({ threadId: shell.id, activeRunId: shell.activeRunId });
      }
    }
    return found;
  });

  const pauseTurn = Effect.fn("UsageLimitRecoveryWorker.pauseTurn")(function* (
    threadId: ThreadId,
    runId: RunId,
    instanceId: ProviderInstanceId,
  ) {
    yield* threads.dispatch({
      type: "run.interrupt",
      commandId: CommandId.make(`reserve-stop:${runId}`),
      threadId,
      runId,
      reason: RESERVE_STOP_REASON,
      holdQueue: true,
    });
    paused.set(threadId, { runId, instanceId });
  });

  const resumeTurn = Effect.fn("UsageLimitRecoveryWorker.resumeTurn")(function* (
    threadId: ThreadId,
    runId: RunId,
  ) {
    yield* threads.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`reserve-resume:${runId}`),
      messageId: MessageId.make(`reserve-resume:${runId}`),
      threadId,
      manualContinuationOfRunId: runId,
      text: "Continue where you left off.",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "agent",
      creationSource: "server",
    });
  });

  const kickQueue = Effect.fn("UsageLimitRecoveryWorker.kickQueue")(function* (
    threadId: ThreadId,
    nowMs: number,
  ) {
    yield* threads.dispatch({
      type: "queue.resume",
      commandId: CommandId.make(`reserve-queue:${threadId}:${nowMs}`),
      threadId,
    });
  });

  // Each step is best effort: the thread's own command checks decide whether it still applies.
  const attempt = <A, E>(label: string, effect: Effect.Effect<A, E>) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("orchestration-v2.usage-reserve.dispatch-failed", { label, cause }),
      ),
    );

  // Holds accounts at the kept share: pauses running turns on an account when it reaches the
  // line, and carries its paused turns on once it is back under the line.
  const reserveSweep = Effect.fn("UsageLimitRecoveryWorker.reserveSweep")(function* (
    nowMs: number,
    keepPercent: ReserveUsageLimitPercent,
  ) {
    const resets = new Map<ProviderInstanceId, number>();
    if (providers !== undefined && (keepPercent !== 0 || atLine.size > 0)) {
      for (const provider of yield* providers.getProviders) {
        const resetAt = reserveUsageLimitResetAt(provider.usageLimits, keepPercent, nowMs);
        if (resetAt !== null) resets.set(provider.instanceId, resetAt);
      }
    }
    let acted = false;
    // Accounts already at the line when the worker starts are not paused, so their running turns
    // keep going; a restart cannot tell whether they were started before or after the line.
    if (!seeded) {
      seeded = true;
      for (const instanceId of resets.keys()) atLine.add(instanceId);
    }
    for (const instanceId of atLine) {
      if (resets.has(instanceId)) continue;
      atLine.delete(instanceId);
      acted = true;
      for (const [threadId, entry] of paused) {
        if (entry.instanceId !== instanceId) continue;
        paused.delete(threadId);
        yield* attempt("resume", resumeTurn(threadId, entry.runId));
      }
      for (const live of yield* liveThreadsOn(instanceId)) {
        yield* attempt("queue", kickQueue(live.threadId, nowMs));
      }
    }
    for (const instanceId of resets.keys()) {
      if (atLine.has(instanceId)) continue;
      atLine.add(instanceId);
      acted = true;
      for (const live of yield* liveThreadsOn(instanceId)) {
        if (live.activeRunId === null) continue;
        yield* attempt("pause", pauseTurn(live.threadId, live.activeRunId, instanceId));
      }
    }
    let wakeAt = Infinity;
    for (const resetAt of resets.values()) wakeAt = Math.min(wakeAt, resetAt);
    return { acted, wakeAt };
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
    let acted = false;
    for (const thread of candidates) {
      const command = limitRecoveryCommand(
        thread,
        preferences.autoResumeLimitedThreads,
        nowMs,
        preferences.snoozeLimitedThreads,
      );
      if (command === null) continue;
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
    const reserve = yield* reserveSweep(nowMs, preferences.reserveUsageLimitPercent);
    // A sweep that acted, or failed to, re-checks on the next tick.
    if (acted || reserve.acted) return;
    const wakeAt = yield* projections.getLimitRecoveryWakeAt(now);
    yield* due.record(readVersion, Math.min(wakeAt ?? Infinity, reserve.wakeAt), nowMs);
  });
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sweep = yield* makeSweep;
    const scheduler = yield* Scheduler.Scheduler;
    yield* scheduler.register("usage-limit-recovery", sweep());
  }),
);
