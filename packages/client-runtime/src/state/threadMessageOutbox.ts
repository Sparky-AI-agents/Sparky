import { CommandId, type EnvironmentId, type ScopedThreadRef } from "@sparky/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { StartThreadTurnInput } from "../operations/commands.ts";
import {
  type QueuedThreadMessage,
  type QueuedThreadMessageInput,
  type QueuedThreadMessages,
  ThreadMessageOutboxStore,
} from "../platform/threadMessageOutboxStore.ts";
import type { ThreadTriageOutboxStorageError } from "../platform/threadTriageOutboxStore.ts";
import { EnvironmentRpcUnavailableError } from "../rpc/client.ts";
import type { EnvironmentShells } from "./environmentShells.ts";
import { isTransient } from "./threadTriageOutbox.ts";

const isUnavailable = Schema.is(EnvironmentRpcUnavailableError);

/** What a send returns when it is kept on the device rather than sent. */
export const QUEUED_ON_DEVICE = { queued: true } as const;

const sameEntries = (a: QueuedThreadMessages, b: QueuedThreadMessages) =>
  a.length === b.length && a.every((entry, index) => entry.commandId === b[index]!.commandId);

/** The form of a turn start that can be stored and sent later, or undefined when it cannot. */
export function queuedMessageInputOf(
  input: StartThreadTurnInput,
): QueuedThreadMessageInput | undefined {
  if (
    input.bootstrap !== undefined ||
    input.commanderId !== undefined ||
    input.manualContinuationOfRunId !== undefined ||
    input.sourceProposedPlan !== undefined ||
    input.message.attachments.length > 0 ||
    input.message.idleCompaction !== undefined ||
    input.dispatchMode === "steer" ||
    input.dispatchMode === "restart"
  ) {
    return undefined;
  }
  return {
    threadId: input.threadId,
    messageId: input.message.messageId,
    text: input.message.text,
    ...(input.message.context === undefined ? {} : { context: input.message.context }),
    ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
    ...(input.titleSeed === undefined ? {} : { titleSeed: input.titleSeed }),
    runtimeMode: input.runtimeMode,
    interactionMode: input.interactionMode,
    ...(input.dispatchMode === undefined ? {} : { dispatchMode: input.dispatchMode }),
    ...(input.freshContext === undefined ? {} : { freshContext: input.freshContext }),
    ...(input.createdAt === undefined ? {} : { createdAt: input.createdAt }),
  };
}

/** The turn start that sends a queued message under its stored command id. */
export function startTurnInputOf(entry: QueuedThreadMessage): StartThreadTurnInput {
  const { input } = entry;
  return {
    threadId: input.threadId,
    commandId: entry.commandId,
    message: {
      messageId: input.messageId,
      role: "user",
      text: input.text,
      attachments: [],
      ...(input.context === undefined ? {} : { context: input.context }),
    },
    ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
    ...(input.titleSeed === undefined ? {} : { titleSeed: input.titleSeed }),
    runtimeMode: input.runtimeMode,
    interactionMode: input.interactionMode,
    ...(input.dispatchMode === undefined ? {} : { dispatchMode: input.dispatchMode }),
    ...(input.freshContext === undefined ? {} : { freshContext: input.freshContext }),
    ...(input.createdAt === undefined ? {} : { createdAt: input.createdAt }),
    // A dead socket fails the attempt at once; the entry stays and is sent again under its id.
    resendAfterSocketLoss: false,
  };
}

/**
 * Messages sent while an environment is unreachable: kept on the device, shown until they are
 * sent, and sent in the order they were typed once the environment's shell is live again.
 */
export const makeThreadMessageOutbox = Effect.fn("ThreadMessageOutbox.make")(function* <SendError>(
  input: {
    readonly shells: EnvironmentShells["Service"];
    /** Runs a send inside the thread's command lane, so a cancel cannot race it. */
    readonly runInLane: <A, E, R>(
      thread: ScopedThreadRef,
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    /** Sends the message under its command id, which the server answers only once. */
    readonly send: (entry: QueuedThreadMessage) => Effect.Effect<unknown, SendError>;
  },
) {
  const store = yield* ThreadMessageOutboxStore;
  const random = yield* SecureRandom.SecureRandom;
  const entries = yield* SubscriptionRef.make<QueuedThreadMessages>([]);
  // Storage is shared with other tabs, so memory takes each result in the order storage gave it.
  const order = yield* Semaphore.make(1);
  const update = (change: (stored: QueuedThreadMessages) => QueuedThreadMessages) =>
    store.update(change).pipe(
      Effect.tap((stored) =>
        SubscriptionRef.update(entries, (current) =>
          sameEntries(current, stored) ? current : stored,
        ),
      ),
      order.withPermit,
    );
  const read = update((stored) => stored);
  const watchers = yield* FiberSet.make();
  const watching = new Set<EnvironmentId>();
  const locks = new Map<EnvironmentId, Semaphore.Semaphore>();

  const forget = (commandId: CommandId) =>
    update((stored) =>
      stored.some((entry) => entry.commandId === commandId)
        ? stored.filter((entry) => entry.commandId !== commandId)
        : stored,
    ).pipe(Effect.ignore);

  // Sends the environment's first message, then the next, until one fails for now. A message the
  // server rejects for good is dropped so it cannot block the ones typed after it.
  const sendNext = (
    environmentId: EnvironmentId,
  ): Effect.Effect<void, ThreadTriageOutboxStorageError> =>
    Effect.gen(function* () {
      const next = (yield* read).find((entry) => entry.environmentId === environmentId);
      if (next === undefined) return;
      const step = yield* input.runInLane(
        { environmentId, threadId: next.input.threadId },
        Effect.gen(function* () {
          // Read again inside the lane: a cancel may have removed it since.
          if (!(yield* read).some((entry) => entry.commandId === next.commandId)) {
            return "next" as const;
          }
          const sent = yield* Effect.exit(input.send(next));
          if (Exit.isFailure(sent) && isTransient(sent.cause)) return "stop" as const;
          if (Exit.isFailure(sent)) {
            yield* Effect.logWarning("Queued message was rejected and dropped", sent.cause);
          }
          yield* forget(next.commandId);
          return "next" as const;
        }),
      );
      if (step === "next") yield* sendNext(environmentId);
    });

  // One drain per environment at a time, so messages go out in the order they were queued.
  const drain = (environmentId: EnvironmentId) => {
    let lock = locks.get(environmentId);
    if (lock === undefined) {
      lock = Semaphore.makeUnsafe(1);
      locks.set(environmentId, lock);
    }
    return lock.withPermit(sendNext(environmentId)).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Queued messages could not be sent", cause)),
    );
  };

  // Sends the environment's queue each time its shell turns live; a shell live already sends now.
  const watch = (environmentId: EnvironmentId) => {
    if (watching.has(environmentId)) return Effect.void;
    watching.add(environmentId);
    return input.shells.changes(environmentId).pipe(
      Stream.map((state) => state.status),
      Stream.changesWith((a, b) => a === b),
      Stream.filter((status) => status === "live"),
      Stream.runForEach(() => drain(environmentId)),
      FiberSet.run(watchers),
      Effect.asVoid,
    );
  };

  // Messages stored by an earlier session are sent once their environment is live.
  yield* read.pipe(
    Effect.flatMap((stored) =>
      Effect.forEach(
        new Set(stored.map((entry) => entry.environmentId)),
        (environmentId) => watch(environmentId),
        { discard: true },
      ),
    ),
    Effect.ignore,
  );

  const queue = (environmentId: EnvironmentId, message: QueuedThreadMessageInput) =>
    Effect.gen(function* () {
      const commandId = CommandId.make(yield* random.uuidV4());
      yield* update((stored) => [...stored, { environmentId, commandId, input: message }]);
      yield* watch(environmentId);
      // Sends now when the environment is live; while it is not, the watch waits for it.
      yield* drain(environmentId).pipe(FiberSet.run(watchers));
      return QUEUED_ON_DEVICE;
    });

  /**
   * Sends `send`, or keeps `message` on the device while the environment is unreachable. A message
   * also waits behind any already queued for its environment, so it cannot overtake them.
   */
  const queueWhenOffline = Effect.fn("ThreadMessageOutbox.queueWhenOffline")(function* <A, E, R>(
    thread: ScopedThreadRef,
    message: QueuedThreadMessageInput,
    send: Effect.Effect<A, E, R>,
  ) {
    const enqueue = queue(thread.environmentId, message);
    const behindQueue = (yield* read).some((entry) => entry.environmentId === thread.environmentId);
    if (behindQueue) return yield* enqueue;
    return yield* send.pipe(
      Effect.catchIf(
        (error): error is E & EnvironmentRpcUnavailableError => isUnavailable(error),
        () => enqueue,
      ),
    );
  });

  /** Removes a message still on the device. False when it was sent already. */
  const cancelQueued = (thread: ScopedThreadRef, commandId: CommandId) => {
    let removed = false;
    return input
      .runInLane(
        thread,
        update((stored) => {
          const kept = stored.filter((entry) => entry.commandId !== commandId);
          removed = kept.length !== stored.length;
          return removed ? kept : stored;
        }),
      )
      .pipe(Effect.map(() => removed));
  };

  /** The environment's queued messages, in the order they were typed. */
  const queued = (environmentId: EnvironmentId) =>
    SubscriptionRef.changes(entries).pipe(
      Stream.map((current) => current.filter((entry) => entry.environmentId === environmentId)),
      Stream.changesWith(sameEntries),
    );

  return { queueWhenOffline, cancelQueued, queued };
});
