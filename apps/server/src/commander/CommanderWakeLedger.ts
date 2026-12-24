import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

/**
 * The last state the Commander was told about, by key: `thread:<id>` for a thread's last finish or
 * question, `pr:<key>` for a pull request's checks and review, and `notify:<id>` for a thread whose
 * completion a launch with `notifyOnCompletion` already reports.
 */
export interface CommanderWakeLedgerShape {
  readonly get: (key: string) => Effect.Effect<string | null, SqlError.SqlError>;
  readonly set: (key: string, value: string) => Effect.Effect<void, SqlError.SqlError>;
}

export class CommanderWakeLedger extends Context.Service<
  CommanderWakeLedger,
  CommanderWakeLedgerShape
>()("sparky/commander/CommanderWakeLedger") {}

export const layer = Layer.effect(
  CommanderWakeLedger,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return CommanderWakeLedger.of({
      get: Effect.fn("CommanderWakeLedger.get")(function* (key) {
        const rows = yield* sql<{ readonly value: string }>`
          SELECT value FROM commander_wake_told WHERE key = ${key}
        `;
        return rows[0]?.value ?? null;
      }),
      set: Effect.fn("CommanderWakeLedger.set")(function* (key, value) {
        yield* sql`
          INSERT INTO commander_wake_told (key, value) VALUES (${key}, ${value})
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `;
      }),
    });
  }),
);

/** Process memory only, for tests. */
export const layerMemory = Layer.sync(CommanderWakeLedger, () => {
  const values = new Map<string, string>();
  return CommanderWakeLedger.of({
    get: Effect.fn("CommanderWakeLedger.getMemory")(function* (key) {
      return yield* Effect.sync(() => values.get(key) ?? null);
    }),
    set: Effect.fn("CommanderWakeLedger.setMemory")(function* (key, value) {
      yield* Effect.sync(() => values.set(key, value));
    }),
  });
});
