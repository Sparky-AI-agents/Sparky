import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS pull_request_automatic_reviews (
      project_id TEXT PRIMARY KEY,
      since TEXT NOT NULL
    ) WITHOUT ROWID
  `;
});
