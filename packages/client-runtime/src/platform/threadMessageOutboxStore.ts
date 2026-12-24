import {
  CommandId,
  EnvironmentId,
  MessageId,
  ModelSelection,
  OrchestrationMessageContext,
  ProviderInteractionMode,
  RuntimeMode,
  ThreadId,
} from "@sparky/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { ThreadTriageOutboxStorageError } from "./threadTriageOutboxStore.ts";

/** A message sent while its environment was unreachable: what the turn start needs, minus attachments. */
export const QueuedThreadMessageInput = Schema.Struct({
  threadId: ThreadId,
  messageId: MessageId,
  text: Schema.String,
  context: Schema.optionalKey(OrchestrationMessageContext),
  modelSelection: Schema.optionalKey(ModelSelection),
  titleSeed: Schema.optionalKey(Schema.String),
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  dispatchMode: Schema.optionalKey(
    Schema.Literals(["auto", "queue", "steer", "restart", "start"]),
  ),
  freshContext: Schema.optionalKey(Schema.Boolean),
  createdAt: Schema.optionalKey(Schema.String),
});
export type QueuedThreadMessageInput = typeof QueuedThreadMessageInput.Type;

export const QueuedThreadMessage = Schema.Struct({
  environmentId: EnvironmentId,
  /** Sent under this id, which the server answers only once, so a resend cannot duplicate it. */
  commandId: CommandId,
  input: QueuedThreadMessageInput,
});
export type QueuedThreadMessage = typeof QueuedThreadMessage.Type;
export type QueuedThreadMessages = ReadonlyArray<QueuedThreadMessage>;

const Stored = Schema.fromJsonString(
  Schema.Struct({ entries: Schema.Array(QueuedThreadMessage) }),
);
const decodeStored = Schema.decodeUnknownExit(Stored);
const encodeStored = Schema.encodeSync(Stored);

/**
 * Messages taken while an environment is offline, kept apart from the environment cache so
 * clearing the cache does not drop them. Removing the environment does. Their order is the
 * order they were typed in.
 */
export interface ThreadMessageOutboxStoreShape {
  /** Stores `change(stored)` in one step and returns it. Returning `stored` itself only reads. */
  readonly update: (
    change: (stored: QueuedThreadMessages) => QueuedThreadMessages,
  ) => Effect.Effect<QueuedThreadMessages, ThreadTriageOutboxStorageError>;
  readonly clearEnvironment: (
    environmentId: EnvironmentId,
  ) => Effect.Effect<void, ThreadTriageOutboxStorageError>;
}

/**
 * `modify` replaces the stored text with `next(stored)`, or keeps it when that is null. Text that
 * no longer decodes reads as empty.
 */
export function makeThreadMessageOutboxStore(
  modify: (
    next: (stored: string | null) => string | null,
  ) => Effect.Effect<void, ThreadTriageOutboxStorageError>,
): ThreadMessageOutboxStoreShape {
  // Platforms whose `modify` reads and writes in separate steps rely on this to not interleave.
  const lock = Semaphore.makeUnsafe(1);
  const update: ThreadMessageOutboxStoreShape["update"] = (change) =>
    lock.withPermits(1)(
      Effect.suspend(() => {
        let result: QueuedThreadMessages = [];
        return modify((raw) => {
          const decoded = raw === null ? undefined : decodeStored(raw);
          const stored =
            decoded !== undefined && Exit.isSuccess(decoded) ? decoded.value.entries : [];
          result = change(stored);
          return result === stored ? null : encodeStored({ entries: result });
        }).pipe(Effect.map(() => result));
      }),
    );
  return {
    update,
    clearEnvironment: (environmentId) =>
      update((stored) =>
        stored.some((entry) => entry.environmentId === environmentId)
          ? stored.filter((entry) => entry.environmentId !== environmentId)
          : stored,
      ).pipe(Effect.asVoid),
  };
}

export class ThreadMessageOutboxStore extends Context.Reference<ThreadMessageOutboxStoreShape>(
  "@sparky/client-runtime/state/ThreadMessageOutboxStore",
  {
    defaultValue: () => {
      let value: string | null = null;
      return makeThreadMessageOutboxStore((next) =>
        Effect.sync(() => {
          value = next(value) ?? value;
        }),
      );
    },
  },
) {}
