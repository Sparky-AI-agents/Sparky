import { describe, expect, it } from "vite-plus/test";

import {
  SPARKY_MCP_TOOL_NAMES,
  resolveSparkyMcpSummaryAction,
  resolveSparkyMcpToolPresentation,
} from "./sparkyMcpToolPresentation.ts";

describe("resolveSparkyMcpToolPresentation", () => {
  it("recognizes every Sparky tool across provider prefixes and completion suffixes", () => {
    for (const tool of SPARKY_MCP_TOOL_NAMES) {
      const presentation = resolveSparkyMcpToolPresentation(tool);
      for (const prefix of [
        "mcp__sparky__",
        "mcp__sparky__",
        "mcp__sparky__",
        "Sparky-code.",
        "sparky.",
        "sparky-code-direct.",
        "mcp__sparky_direct__",
        "sparky/",
        "sparky:",
        "mcp_sparkycode_",
        "Sparky Code ",
        "sparky · ",
      ]) {
        expect(resolveSparkyMcpToolPresentation(`${prefix}${tool} completed`), tool).toEqual(
          presentation,
        );
      }
      expect(resolveSparkyMcpToolPresentation(`mcp__another-server__${tool}`), tool).toBeNull();
    }
  });
});

describe("resolveSparkyMcpSummaryAction", () => {
  it("summarizes an action tool by the action each call ran", () => {
    expect(resolveSparkyMcpSummaryAction("mcp__sparky__sparky_queue", { action: "list" })).toBe(
      "queue-list",
    );
    expect(resolveSparkyMcpSummaryAction("sparky_queue", { action: "edit" })).toBe("queue-edit");
    expect(resolveSparkyMcpSummaryAction("sparky_thread_transfer", { action: "status" })).toBe(
      "thread-transfers",
    );
    expect(resolveSparkyMcpSummaryAction("sparky_thread_configure", {})).toBe(
      "thread-configuration",
    );
    expect(resolveSparkyMcpSummaryAction("schedule_task", { scheduledTaskId: "task-1" })).toBe(
      "schedule-update",
    );
    expect(resolveSparkyMcpSummaryAction("delegate_task", { task: "x" })).toBe("delegate");
  });
});
