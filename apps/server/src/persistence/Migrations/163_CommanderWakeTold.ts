import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The last state the Commander was told about, per thread and per pull request, so a restart does not repeat it. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE commander_wake_told (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    ) WITHOUT ROWID
  `;
});
