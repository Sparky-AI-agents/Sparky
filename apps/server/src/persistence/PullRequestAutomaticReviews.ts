import { IsoDateTime, ProjectId } from "@sparky/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import {
  PersistenceDecodeError,
  PersistenceSqlError,
  type PullRequestAutomaticReviewRepositoryError,
} from "./Errors.ts";

const SinceRow = Schema.Struct({ projectId: ProjectId, since: IsoDateTime });

export class PullRequestAutomaticReviewRepository extends Context.Service<
  PullRequestAutomaticReviewRepository,
  {
    /**
     * Keeps when automatic review was turned on for exactly these projects: a new one starts at
     * `now`, and one no longer listed is forgotten, so turning it on again starts over.
     */
    readonly sync: (
      projectIds: ReadonlyArray<ProjectId>,
      now: string,
    ) => Effect.Effect<ReadonlyMap<ProjectId, string>, PullRequestAutomaticReviewRepositoryError>;
  }
>()("sparky/persistence/PullRequestAutomaticReviews/PullRequestAutomaticReviewRepository") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const listRows = SqlSchema.findAll({
    Request: Schema.Void,
    Result: SinceRow,
    execute: () =>
      sql`SELECT project_id AS "projectId", since AS "since" FROM pull_request_automatic_reviews`,
  });

  return PullRequestAutomaticReviewRepository.of({
    sync: Effect.fn("PullRequestAutomaticReviewRepository.sync")(
      function* (projectIds, now) {
        const since = new Map(
          (yield* listRows(undefined)).map((row) => [row.projectId, row.since] as const),
        );
        const enabled = new Set(projectIds);
        for (const projectId of [...since.keys()]) {
          if (enabled.has(projectId)) continue;
          yield* sql`DELETE FROM pull_request_automatic_reviews WHERE project_id = ${projectId}`;
          since.delete(projectId);
        }
        for (const projectId of enabled) {
          if (since.has(projectId)) continue;
          yield* sql`
            INSERT INTO pull_request_automatic_reviews (project_id, since)
            VALUES (${projectId}, ${now})
          `;
          since.set(projectId, now);
        }
        return since;
      },
      Effect.mapError((cause) =>
        Schema.isSchemaError(cause)
          ? PersistenceDecodeError.fromSchemaError("PullRequestAutomaticReview", cause)
          : new PersistenceSqlError({ operation: "syncPullRequestAutomaticReviews", cause }),
      ),
    ),
  });
});

export const layer = Layer.effect(PullRequestAutomaticReviewRepository, make);
