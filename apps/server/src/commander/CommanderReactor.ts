import {
  COMMANDER_THREAD_ID,
  CommandId,
  ThreadId,
  isListedThreadLineage,
  MessageId,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
} from "@sparky/contracts";
import { commanderStandsDown } from "@sparky/shared/commanderChat";
import { resolveSparkyMcpToolId } from "@sparky/shared/sparkyMcpToolPresentation";
import { compactDynamicToolOutput } from "@sparky/shared/toolOutput";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { isTerminalRunStatus } from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  threadPullRequestKeyOf,
  visibleThreadPullRequests,
} from "../sourceControl/threadPullRequests.ts";
import * as CommanderWakeLedger from "./CommanderWakeLedger.ts";
import {
  COMMANDER_REMINDER_TEXT,
  commanderRunEndAction,
  COMMANDER_REMINDER_MESSAGE_PREFIX,
  COMMANDER_WAKE_MESSAGE_PREFIX,
} from "./commanderReminder.ts";
import {
  type CommanderWakeItem,
  commanderWakeId,
  commanderWakeText,
  notifyKey,
  pullRequestWake,
  threadFinishedWake,
  threadQuestionWake,
  threadWakeKey,
} from "./commanderWakes.ts";

const isNotifyLaunch = (input: unknown): boolean =>
  typeof input === "object" && input !== null && "notifyOnCompletion" in input
    ? (input as { readonly notifyOnCompletion: unknown }).notifyOnCompletion === true
    : false;

/** Events close together become one wake-up: this long after the first one. */
export const WAKE_DEBOUNCE = Duration.seconds(3);
/** A wake-up that could not start, or a Commander that cannot run, is retried this slowly. */
const RETRY_AFTER_MS = 60_000;
const HELD_RECHECK_MS = 30_000;
const TICK = Duration.seconds(1);
/** The Commander's recent messages, enough to find its last reply to the user. */
const RECENT_MESSAGES = 200;

const logFailure = (message: string) => (cause: unknown) =>
  Effect.logWarning(message, { cause }).pipe(Effect.asVoid);

export class CommanderReactor extends Context.Service<
  CommanderReactor,
  { readonly start: () => Effect.Effect<void, never, Scope.Scope> }
>()("sparky/commander/CommanderReactor") {}

export interface CommanderReactorDeps {
  readonly engine: Pick<Orchestrator.OrchestratorV2Shape, "dispatch" | "streamDomainEvents">;
  readonly projections: Pick<
    ProjectionStore.ProjectionStoreV2Shape,
    "findThread" | "getThreadRecords"
  >;
  readonly ledger: CommanderWakeLedger.CommanderWakeLedgerShape;
  /** Whether this environment's Commander is not the user's. */
  readonly standsDown: Effect.Effect<boolean>;
}

/**
 * Turns committed events into the Commander's own messages: its reply reminder, and wake-ups for
 * other threads and pull requests. It reads only events and projections, so the orchestrator
 * stays unaware of it.
 */
export const makeCommanderReactor = (deps: CommanderReactorDeps) => {
  const { engine, projections, ledger } = deps;
  // Events and ticks share state, so they run one at a time.
  const turn = Semaphore.makeUnsafe(1);
  const pending = new Map<string, CommanderWakeItem>();
  let queuedAt: number | null = null;
  // Infinity while the Commander is running: its run's end sets it back to 0.
  let nextAttemptAt = 0;

  const queue = Effect.fn("CommanderReactor.queue")(function* (
    items: ReadonlyArray<CommanderWakeItem>,
  ) {
    if (items.length === 0) return;
    if (pending.size === 0) queuedAt = yield* Clock.currentTimeMillis;
    for (const item of items) pending.set(item.key, item);
  });

  const commanderRuns = Effect.suspend(() =>
    projections
      .getThreadRecords(COMMANDER_THREAD_ID, ["runs"])
      .pipe(Effect.map((record) => record.runs)),
  );

  /** Sends the pending wake-up if the Commander can take it now; otherwise it waits. */
  const deliver = Effect.fn("CommanderReactor.deliver")(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (yield* deps.standsDown) {
      nextAttemptAt = now + HELD_RECHECK_MS;
      return;
    }
    const runs = yield* commanderRuns;
    if (runs.some((run) => !isTerminalRunStatus(run.status))) {
      nextAttemptAt = Number.POSITIVE_INFINITY;
      return;
    }
    const latest = runs.toSorted((a, b) => b.ordinal - a.ordinal)[0];
    if (latest?.status === "failed") {
      nextAttemptAt = now + HELD_RECHECK_MS;
      return;
    }
    const batch: CommanderWakeItem[] = [];
    for (const item of pending.values()) {
      if ((yield* ledger.get(item.key)) !== item.told) batch.push(item);
    }
    if (batch.length === 0) {
      pending.clear();
      queuedAt = null;
      return;
    }
    const sent = yield* engine
      .dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`server:commander-wake:${commanderWakeId(batch)}`),
        threadId: COMMANDER_THREAD_ID,
        messageId: MessageId.make(`${COMMANDER_WAKE_MESSAGE_PREFIX}${commanderWakeId(batch)}`),
        text: commanderWakeText(batch),
        notification: {
          source: { kind: "system" },
          outcome: "updated",
          summary: `Commander woken: ${batch.length === 1 ? "1 update" : `${batch.length} updates`}`,
        },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      })
      .pipe(
        Effect.as(true),
        Effect.catchCause((cause) =>
          Effect.logWarning("waking the Commander failed; it will retry", { cause }).pipe(
            Effect.as(false),
          ),
        ),
      );
    if (!sent) {
      nextAttemptAt = now + RETRY_AFTER_MS;
      return;
    }
    for (const item of batch) {
      yield* ledger
        .set(item.key, item.told)
        .pipe(Effect.catchCause(logFailure("saving a wake's state failed")));
      if (pending.get(item.key)?.told === item.told) pending.delete(item.key);
    }
    queuedAt = pending.size === 0 ? null : now;
    nextAttemptAt = 0;
  });

  const tick = turn.withPermits(1)(
    Effect.gen(function* () {
      if (pending.size === 0 || queuedAt === null) return;
      const now = yield* Clock.currentTimeMillis;
      if (now < nextAttemptAt || now - queuedAt < Duration.toMillis(WAKE_DEBOUNCE)) return;
      yield* deliver();
    }).pipe(Effect.catchCause(logFailure("delivering Commander wake-ups failed"))),
  );

  /** A top-level thread that the Commander is told about: not a subagent, side chat or archive. */
  const watchedThread = (thread: OrchestrationV2AppThread | null) =>
    thread !== null &&
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    isListedThreadLineage(thread.lineage) &&
    thread.id !== COMMANDER_THREAD_ID
      ? thread
      : null;

  const commanderRunEnded = Effect.fn("CommanderReactor.commanderRunEnded")(function* (
    run: OrchestrationV2Run,
  ) {
    nextAttemptAt = 0;
    const record = yield* projections.getThreadRecords(COMMANDER_THREAD_ID, ["runs", "messages"], {
      recentMessageLimit: RECENT_MESSAGES,
    });
    const action = commanderRunEndAction({
      run,
      messages: record.messages,
      otherRunsActive: record.runs.some(
        (other) => other.id !== run.id && !isTerminalRunStatus(other.status),
      ),
    });
    if (action.type === "remind") {
      const key = action.userMessageId;
      yield* engine.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`server:commander-reminder:${key}`),
        threadId: COMMANDER_THREAD_ID,
        messageId: MessageId.make(`${COMMANDER_REMINDER_MESSAGE_PREFIX}${key}`),
        text: COMMANDER_REMINDER_TEXT,
        notification: {
          source: { kind: "system" },
          outcome: "updated",
          summary: "Commander reminded to reply",
        },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      });
    } else if (action.type === "send-last-text") {
      yield* engine.dispatch({
        type: "commander.message.send",
        commandId: CommandId.make(`server:commander-fallback:${action.runId}`),
        threadId: COMMANDER_THREAD_ID,
        messageId: MessageId.make(`message:commander-fallback:${action.runId}`),
        text: action.text,
        attachments: [],
        withdraw: [],
      });
    }
  });

  const handleEvent = Effect.fn("CommanderReactor.handleEvent")(function* (
    event: OrchestrationV2DomainEvent,
  ) {
    switch (event.type) {
      case "run.updated": {
        if (event.threadId === COMMANDER_THREAD_ID) {
          if (isTerminalRunStatus(event.payload.status)) {
            yield* commanderRunEnded(event.payload);
          }
          return;
        }
        const { status } = event.payload;
        if (status !== "completed" && status !== "failed") return;
        const thread = watchedThread(yield* projections.findThread(event.threadId));
        if (thread === null) return;
        // A launch with notifyOnCompletion already tells the Commander about this run.
        if ((yield* ledger.get(notifyKey(thread.id))) === event.payload.id) return;
        yield* queue([
          threadFinishedWake({
            threadId: thread.id,
            title: thread.title,
            runId: event.payload.id,
            status,
          }),
        ]);
        return;
      }
      case "runtime-request.updated": {
        if (event.threadId === COMMANDER_THREAD_ID || event.payload.status !== "pending") return;
        const thread = watchedThread(yield* projections.findThread(event.threadId));
        if (thread === null) return;
        yield* queue([
          threadQuestionWake({
            threadId: thread.id,
            title: thread.title,
            requestId: event.payload.id,
            kind: event.payload.kind,
          }),
        ]);
        return;
      }
      case "turn-item.updated": {
        // A launch with notifyOnCompletion makes its own completion notice, so the wake leaves that run out.
        const item = event.payload;
        if (event.threadId !== COMMANDER_THREAD_ID || item.type !== "dynamic_tool") return;
        if (resolveSparkyMcpToolId(item.toolName) !== "sparky_thread_launch") return;
        if (item.status !== "completed" || !isNotifyLaunch(item.input)) return;
        const reported = compactDynamicToolOutput(item.output, item.toolName)?.threadId;
        if (reported === undefined) return;
        const launched = ThreadId.make(reported);
        const runs = yield* projections.getThreadRecords(launched, ["runs"]);
        const first = runs.runs.toSorted((a, b) => a.ordinal - b.ordinal)[0];
        if (first === undefined) return;
        yield* ledger.set(notifyKey(launched), first.id);
        return;
      }
      case "thread.pull-request-synced": {
        const thread = watchedThread(event.payload);
        if (thread === null) return;
        for (const link of visibleThreadPullRequests(thread.pullRequests ?? [])) {
          if (link.snapshot === null) continue;
          const item = pullRequestWake({
            key: threadPullRequestKeyOf(link),
            url: link.url,
            threadId: thread.id,
            title: thread.title,
            snapshot: link.snapshot,
          });
          const told = yield* ledger.get(item.key);
          // The first sync of a pull request is its baseline, not news.
          if (told === null) {
            yield* ledger.set(item.key, item.told);
          } else if (told !== item.told) {
            yield* queue([item]);
          }
        }
        return;
      }
      default:
        return;
    }
  });

  const handle = (event: OrchestrationV2DomainEvent) =>
    turn.withPermits(1)(
      handleEvent(event).pipe(Effect.catchCause(logFailure("handling a Commander event failed"))),
    );

  const start: CommanderReactor["Service"]["start"] = Effect.fn("CommanderReactor.start")(
    function* () {
      yield* forkParked(
        Stream.runForEach(engine.streamDomainEvents, handle).pipe(
          Effect.catchCause(logFailure("the Commander's event stream failed")),
        ),
      );
      yield* forkParked(Effect.forever(Effect.sleep(TICK).pipe(Effect.andThen(tick))));
    },
  );

  return { start, handle, tick };
};

export const layer = Layer.effect(
  CommanderReactor,
  Effect.gen(function* () {
    const engine = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const ledger = yield* CommanderWakeLedger.CommanderWakeLedger;
    const settings = yield* ServerSettings.ServerSettingsService;
    const environment = yield* ServerEnvironment.ServerEnvironmentIdentity;
    const reactor = makeCommanderReactor({
      engine,
      projections,
      ledger,
      // An unreadable setting holds wake-ups rather than risking a second Commander.
      standsDown: Effect.gen(function* () {
        const current = yield* settings.getSettings;
        return commanderStandsDown(current.commanderHome, yield* environment.getEnvironmentId);
      }).pipe(Effect.orElseSucceed(() => true)),
    });
    return CommanderReactor.of({ start: reactor.start });
  }),
);
