import { CommandId, EnvironmentId, ThreadId } from "@sparky/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

export const PendingThreadTriage = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  commandId: CommandId,
  action: Schema.Union([
    Schema.Struct({ type: Schema.Literal("settle") }),
    Schema.Struct({
      type: Schema.Literal("snooze"),
      snoozedUntil: Schema.String,
      untilPullRequestUpdate: Schema.optional(Schema.Boolean),
    }),
  ]),
  queuedAt: Schema.DateTimeUtcFromString,
  /** The thread as the user saw it; if it shows otherwise on reconnect, the change is dropped. */
  seen: Schema.String,
});
export type PendingThreadTriage = typeof PendingThreadTriage.Type;
export type PendingThreadTriages = ReadonlyArray<PendingThreadTriage>;

export class ThreadTriageOutboxStorageError extends Schema.TaggedError<ThreadTriageOutboxStorageError>()(
  "ThreadTriageOutboxStorageError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not save the change for later sync.";
  }
}

/**
 * `modify` replaces the stored text with `next(stored)`, or keeps it when that is null.
 */
export type OutboxModify = (
  next: (stored: string | null) => string | null,
) => Effect.Effect<void, ThreadTriageOutboxStorageError>;

/** A `modify` that keeps the text in memory, for a platform without its own storage. */
export const memoryOutboxModify = (): OutboxModify => {
  let value: string | null = null;
  return (next) =>
    Effect.sync(() => {
      value = next(value) ?? value;
    });
};

/**
 * Changes taken while an environment is offline, kept apart from the environment cache so
 * clearing the cache does not drop them. Removing the environment does.
 */
export interface OutboxStore<Entry> {
  /** Stores `change(stored)` in one step and returns it. Returning `stored` itself only reads. */
  readonly update: (
    change: (stored: ReadonlyArray<Entry>) => ReadonlyArray<Entry>,
  ) => Effect.Effect<ReadonlyArray<Entry>, ThreadTriageOutboxStorageError>;
  readonly clearEnvironment: (
    environmentId: EnvironmentId,
  ) => Effect.Effect<void, ThreadTriageOutboxStorageError>;
}

/** `stored` without the entries `drop` matches; `stored` itself when none do, which only reads. */
export const withoutEntries = <Entry>(
  stored: ReadonlyArray<Entry>,
  drop: (entry: Entry) => boolean,
) => {
  const kept = stored.filter((entry) => !drop(entry));
  return kept.length === stored.length ? stored : kept;
};

/** Text that no longer decodes reads as empty. */
export function makeOutboxStore<Entry extends { readonly environmentId: EnvironmentId }, Encoded>(
  schema: Schema.Codec<Entry, Encoded>,
  modify: OutboxModify,
): OutboxStore<Entry> {
  const Stored = Schema.fromJsonString(Schema.Struct({ entries: Schema.Array(schema) }));
  const decodeStored = Schema.decodeUnknownExit(Stored);
  const encodeStored = Schema.encodeSync(Stored);
  // Platforms whose `modify` reads and writes in separate steps rely on this to not interleave.
  const lock = Semaphore.makeUnsafe(1);
  const update: OutboxStore<Entry>["update"] = (change) =>
    lock.withPermits(1)(
      Effect.suspend(() => {
        let result: ReadonlyArray<Entry> = [];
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
        withoutEntries(stored, (entry) => entry.environmentId === environmentId),
      ).pipe(Effect.asVoid),
  };
}

/** Settle and snooze kept on the device. */
export interface ThreadTriageOutboxStoreShape extends OutboxStore<PendingThreadTriage> {
  /** Emits when another writer, such as another tab, changed what is stored. */
  readonly changes: Stream.Stream<void>;
}

/** `changes` defaults to none, for a store with one writer. */
export function makeThreadTriageOutboxStore(
  modify: OutboxModify,
  changes: Stream.Stream<void> = Stream.empty,
): ThreadTriageOutboxStoreShape {
  return { ...makeOutboxStore(PendingThreadTriage, modify), changes };
}

export class ThreadTriageOutboxStore extends Context.Reference<ThreadTriageOutboxStoreShape>(
  "@sparky/client-runtime/state/ThreadTriageOutboxStore",
  { defaultValue: () => makeThreadTriageOutboxStore(memoryOutboxModify()) },
) {}
