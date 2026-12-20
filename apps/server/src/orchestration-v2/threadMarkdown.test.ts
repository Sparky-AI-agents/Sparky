import { describe, expect, it } from "@effect/vitest";
import type { OrchestrationV2ProjectedTurnItem } from "@sparky/contracts";
import * as DateTime from "effect/DateTime";

import { renderThreadMarkdown, TOOL_OUTPUT_MAX_CHARS } from "./threadMarkdown.ts";

// Only the fields the renderer reads; the rest of a turn item is not part of these cases.
const row = (item: Record<string, unknown>) =>
  ({ item }) as unknown as OrchestrationV2ProjectedTurnItem;

const transcript = (items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>) => ({
  title: "Fix login",
  updatedAt: DateTime.makeUnsafe("2026-12-19T10:00:00.000Z"),
  items,
});

describe("renderThreadMarkdown", () => {
  it("writes the title, date, then each message under its role", () => {
    const markdown = renderThreadMarkdown(
      transcript([
        row({ type: "user_message", text: "fix the login" }),
        row({ type: "assistant_message", text: "Done." }),
      ]),
    );
    expect(markdown).toBe(
      "# Fix login\n\nDate: 2026-12-19T10:00:00.000Z\n\n## User\n\nfix the login\n\n## Assistant\n\nDone.\n",
    );
  });

  it("redacts secret-shaped strings in messages and tool output before writing", () => {
    const markdown = renderThreadMarkdown(
      transcript([
        row({ type: "user_message", text: "my key is sk-ant-api03-abcdefghijkl" }),
        row({
          type: "command_execution",
          input: "gh auth login --with-token",
          output: "token ghp_abcdefghijklmnop accepted",
        }),
      ]),
    );
    expect(markdown).not.toContain("sk-ant-api03");
    expect(markdown).not.toContain("ghp_abcdefghijklmnop");
    expect(markdown).toContain("[redacted]");
  });

  it("cuts long tool output and says so in the file", () => {
    const output = "a".repeat(TOOL_OUTPUT_MAX_CHARS + 500);
    const markdown = renderThreadMarkdown(
      transcript([row({ type: "command_execution", input: "cat big.log", output })]),
    );
    expect(markdown).toContain(
      `[Output truncated: showing the first ${TOOL_OUTPUT_MAX_CHARS} of ${TOOL_OUTPUT_MAX_CHARS + 500} characters.]`,
    );
    expect(markdown).not.toContain("a".repeat(TOOL_OUTPUT_MAX_CHARS + 1));
  });
});
