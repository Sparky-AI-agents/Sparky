import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The HTML and CSS sit apart, so reading a design or commenting on it never loads its pages.
  yield* sql`
    CREATE TABLE IF NOT EXISTS designs (
      design_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      document_json TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX IF NOT EXISTS designs_by_project ON designs (project_id)`;
  yield* sql`
    CREATE TABLE IF NOT EXISTS design_sources (
      design_id TEXT NOT NULL,
      variation_id TEXT NOT NULL,
      html TEXT NOT NULL,
      css TEXT NOT NULL,
      PRIMARY KEY (design_id, variation_id)
    )
  `;
});
