import { CommandId, type EnvironmentId, type ScopedThreadRef } from "@sparky/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { StartThreadTurnInput } from "../operations/commands.ts";
import {
  type QueuedThreadMessage,
  type QueuedThreadMessageInput,
  ThreadMessageOutboxStore,
} from "../platform/threadMessageOutboxStore.ts";
import {
  type ThreadTriageOutboxStorageError,
  withoutEntries,
} from "../platform/threadTriageOutboxStore.ts";
import { EnvironmentRpcUnavailableError } from "../rpc/client.ts";
import type { EnvironmentShells } from "./environmentShells.ts";
import { isTransient, makeOutboxEntries } from "./threadTriageOutbox.ts";

const isUnavailable = Schema.is(EnvironmentRpcUnavailableError);

/** What a send returns when it is kept on the device rather than sent. */
export const QUEUED_ON_DEVICE = { queued: true } as const;

/** The form of a turn start that can be stored and sent later, or undefined when it cannot. */
function queuedMessageInputOf(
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
export function startTurnInputOf({ commandId, input }: QueuedThreadMessage): StartThreadTurnInput {
  const { messageId, text, context, ...turn } = input;
  return {
    ...turn,
    commandId,
    message: {
      messageId,
      role: "user",
      text,
      attachments: [],
      ...(context === undefined ? {} : { context }),
    },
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
  const { update, read, forget, changesFor } = yield* makeOutboxEntries(store);
  const watchers = yield* FiberSet.make();
  // One per watched environment: a single drain at a time keeps messages in the order queued.
  const locks = new Map<EnvironmentId, Semaphore.Semaphore>();

  // Sends the environment's first message, then the next, until one fails for now. A message the
  // server rejects for good is dropped so it cannot block the ones typed after it.
  const sendNext = (
    environmentId: EnvironmentId,
  ): Effect.Effect<void, ThreadTriageOutboxStorageError> =>
    Effect.gen(function* () {
      const next = (yield* read).find((entry) => entry.environmentId === environmentId);
      if (next === undefined) return;
      const more = yield* input.runInLane(
        { environmentId, threadId: next.input.threadId },
        Effect.gen(function* () {
          // Read again inside the lane: a cancel may have removed it since.
          if (!(yield* read).some((entry) => entry.commandId === next.commandId)) return true;
          const sent = yield* Effect.exit(input.send(next));
          if (Exit.isFailure(sent)) {
            if (isTransient(sent.cause)) return false;
            yield* Effect.logWarning("Queued message was rejected and dropped", sent.cause);
          }
          yield* forget(next.commandId);
          return true;
        }),
      );
      if (more) yield* sendNext(environmentId);
    });

  const drain = (environmentId: EnvironmentId) =>
    locks
      .get(environmentId)!
      .withPermit(sendNext(environmentId))
      .pipe(
        Effect.catchCause((cause) => Effect.logWarning("Queued messages could not be sent", cause)),
      );

  // Sends the environment's queue each time its shell turns live; a shell live already sends now.
  const watch = (environmentId: EnvironmentId) => {
    if (locks.has(environmentId)) return Effect.void;
    locks.set(environmentId, Semaphore.makeUnsafe(1));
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
   * Sends `send`, or keeps the message of `turn` on the device while the environment is
   * unreachable. A message also waits behind any already queued for its environment, so it cannot
   * overtake them.
   */
  const queueWhenOffline = Effect.fn("ThreadMessageOutbox.queueWhenOffline")(function* <A, E, R>(
    thread: ScopedThreadRef,
    turn: StartThreadTurnInput,
    send: Effect.Effect<A, E, R>,
  ) {
    const message = queuedMessageInputOf(turn);
    if (message === undefined) return yield* send;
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
          const kept = withoutEntries(stored, (entry) => entry.commandId === commandId);
          removed = kept !== stored;
          return kept;
        }),
      )
      .pipe(Effect.map(() => removed));
  };

  return { queueWhenOffline, cancelQueued, queued: changesFor };
});
