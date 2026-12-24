import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** A task the Commander created or changed: every run's thread counts as the Commander's. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN started_by_commander INTEGER NOT NULL DEFAULT 0`;
});
