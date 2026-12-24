import { COMMANDER_THREAD_ID, type RuntimeMode } from "@sparky/contracts";

import { runtimeModeRank } from "../mcp/delegatedTaskModes.ts";
import type { McpInvocationScope } from "../mcp/McpInvocationContext.ts";

/** Whether the Commander makes this call, here or over an environment link. */
export const calledByCommander = (scope: Pick<McpInvocationScope, "thread" | "client">): boolean =>
  scope.thread?.threadId === COMMANDER_THREAD_ID ||
  scope.client?.senderThread?.threadId === COMMANDER_THREAD_ID;

/**
 * The broadest mode the Commander may start work in. It runs with full access itself, so its
 * workers take the user's default for new threads, not its own mode.
 */
export const commanderWorkerMode = (own: RuntimeMode, newThreads: RuntimeMode): RuntimeMode =>
  runtimeModeRank(newThreads) < runtimeModeRank(own) ? newThreads : own;
