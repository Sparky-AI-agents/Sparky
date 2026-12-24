import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * What a Commander button approves, and which approvals a merge or delete has used. A gated call
 * spends its approval only after it succeeds, so a failed call can be retried without asking again.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE commander_approval_grant (
      message_id TEXT NOT NULL,
      button TEXT NOT NULL,
      kind TEXT NOT NULL,
      target TEXT NOT NULL,
      head_sha TEXT,
      PRIMARY KEY (message_id, kind, target)
    )
  `;
  yield* sql`CREATE INDEX commander_approval_grant_target ON commander_approval_grant (kind, target)`;
  yield* sql`
    CREATE TABLE commander_approval_spent (
      source TEXT NOT NULL,
      kind TEXT NOT NULL,
      target TEXT NOT NULL,
      PRIMARY KEY (source, kind, target)
    ) WITHOUT ROWID
  `;
});
