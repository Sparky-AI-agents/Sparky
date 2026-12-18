import { assert, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { formatReleaseSummary } from "./generate-release-notes.ts";

const commit = (subject: string) => ({ subject, authorName: "Ada" });

it("counts the remaining fixes outside the highlights", () => {
  const summary = formatReleaseSummary(
    [
      commit("feat(web): add thing (#1)"),
      commit("fix(web): scoped (#2)"),
      commit("fix: unscoped (#3)"),
    ],
    [{ label: "Thing", detail: "Users can do the thing.", commits: [1] }],
  );

  assert.deepStrictEqual(
    summary,
    Option.some("- **Thing.** Users can do the thing.\n\n### Plus 2 more bug fixes."),
  );
});
