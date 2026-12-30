import type {
  ChatAttachment,
  OrchestrationV2HistoricalMessage,
  OrchestrationV2ThreadContextEstimate,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@sparky/contracts";
import { estimateTextTokens } from "@sparky/provider-core/server/handoffBudget";

import { turnItemsSinceContextBoundary } from "./contextBoundary.ts";
import { visibleConversationItems } from "./ContextHandoffService.ts";

/** The turn items that take up room in a context window, so the only ones worth reading. */
export const CONTEXT_ESTIMATE_ITEM_TYPES = [
  "user_message",
  "assistant_message",
  "proposed_plan",
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
  "subagent",
  "compaction",
] as const satisfies ReadonlyArray<OrchestrationV2TurnItem["type"]>;

// A picture is billed by its dimensions, which are not stored. Providers downscale to about this.
const IMAGE_TOKENS = 1_600;
// Agents clip a longer tool result before it reaches the model.
const MAX_TOOL_TOKENS = 25_000;
const MAX_VALUE_DEPTH = 32;
const BASE64_BODY = /^[A-Za-z0-9+/_-]{1024,}={0,2}$/;

/** Text tokens of a stored tool payload, counting inline image bytes as one picture. */
function valueTokens(value: unknown, depth = 0): number {
  if (typeof value === "string") {
    return BASE64_BODY.test(value) ? IMAGE_TOKENS : estimateTextTokens(value);
  }
  if (value === undefined || value === null || depth > MAX_VALUE_DEPTH) return 0;
  if (typeof value !== "object") return 1;
  let tokens = 0;
  for (const entry of Object.values(value)) tokens += valueTokens(entry, depth + 1);
  return tokens;
}

function attachmentTokens(attachment: ChatAttachment): number {
  // Files reach the agent as a saved path it reads with a tool; only pictures go in whole.
  if (attachment.type !== "image") return estimateTextTokens(attachment.name);
  const source = "source" in attachment ? attachment.source : undefined;
  return IMAGE_TOKENS + valueTokens(source?.accessibility ?? source?.accessibleText);
}

function toolTokens(item: OrchestrationV2TurnItem): number {
  switch (item.type) {
    case "command_execution":
      return valueTokens([item.input, item.output]);
    case "file_change":
      return valueTokens([item.fileName, item.diffStr ?? [item.oldStr, item.newStr], item.changes]);
    case "file_search":
      return valueTokens([item.pattern, item.results]);
    case "web_search":
      return valueTokens([item.patterns, item.results]);
    case "dynamic_tool":
      return valueTokens([item.toolName, item.input, item.output]);
    case "subagent":
      return valueTokens([item.prompt, item.result]);
    default:
      return 0;
  }
}

type Split = { -readonly [K in keyof OrchestrationV2ThreadContextEstimate]: number };

function addItem(split: Split, item: OrchestrationV2TurnItem): void {
  switch (item.type) {
    case "user_message":
      split.userMessages += valueTokens([item.text, item.context?.records]);
      for (const attachment of item.attachments) split.attachments += attachmentTokens(attachment);
      return;
    case "assistant_message":
      split.agentReplies += estimateTextTokens(item.text);
      return;
    case "proposed_plan":
      split.agentReplies += estimateTextTokens(item.markdown);
      return;
    default:
      if (item.type === "dynamic_tool" && item.viewedImagePath !== undefined) {
        split.attachments += IMAGE_TOKENS;
      }
      split.toolCalls += Math.min(MAX_TOOL_TOKENS, toolTokens(item));
  }
}

function addHistoricalMessage(split: Split, message: OrchestrationV2HistoricalMessage): void {
  const tokens = estimateTextTokens(message.text);
  if (message.kind === "user_message") split.userMessages += tokens;
  else if (message.kind === "command_execution" || message.kind === "file_change") {
    split.toolCalls += tokens;
  } else split.agentReplies += tokens;
}

/**
 * What the active provider thread still holds: its own items and the history handed to it, from
 * its last compaction on. Thinking is left out, since providers drop it from later turns.
 */
export function estimateThreadContext(input: {
  readonly projection: Pick<
    OrchestrationV2ThreadProjection,
    "thread" | "runs" | "attempts" | "providerThreads" | "contextHandoffs" | "turnItems"
  >;
  /** Rows inherited from fork ancestors; a native fork's session holds them. */
  readonly inheritedItems: ReadonlyArray<OrchestrationV2TurnItem>;
}): OrchestrationV2ThreadContextEstimate {
  const { projection } = input;
  const providerThread = projection.providerThreads.find(
    (candidate) => candidate.id === projection.thread.activeProviderThreadId,
  );
  const runs = new Map(projection.runs.map((run) => [run.id, run]));
  const ordinalOf = (runId: OrchestrationV2TurnItem["runId"]) =>
    runId === null ? 0 : (runs.get(runId)?.ordinal ?? 0);
  const bounded = turnItemsSinceContextBoundary(projection);

  const handoffs = projection.contextHandoffs.flatMap((handoff) => {
    if (providerThread === undefined || handoff.toProviderThreadId !== providerThread.id) return [];
    const run = runs.get(handoff.targetRunId);
    if (handoff.status !== "ready" || run === undefined || run.status === "rolled_back") return [];
    const { delivery } = handoff;
    // History delivered to a session this thread has since replaced is gone with it.
    if (
      delivery !== undefined &&
      (delivery.status === "pending" ||
        delivery.nativeThreadId !== providerThread.nativeThreadRef?.nativeId)
    ) {
      return [];
    }
    return run.ordinal < bounded.boundary ? [] : [{ handoff, ordinal: run.ordinal }];
  });
  // A full summary starts a fresh session, which never saw anything before it.
  const freshFrom = Math.max(
    0,
    ...handoffs.flatMap(({ handoff, ordinal }) =>
      handoff.strategy === "full_thread_summary" || handoff.strategy === "checkpoint_summary"
        ? [ordinal]
        : [],
    ),
  );

  const own = visibleConversationItems(projection, bounded.turnItems).filter(
    (item) =>
      (providerThread === undefined ||
        item.providerThreadId === null ||
        item.providerThreadId === providerThread.id) &&
      (freshFrom === 0 || ordinalOf(item.runId) >= freshFrom),
  );
  const inherits =
    freshFrom === 0 &&
    bounded.boundary === 0 &&
    (providerThread === undefined || providerThread.forkedFrom !== null);
  const history = inherits ? input.inheritedItems.concat(own) : own;
  const compactedAt = history.findLastIndex(
    (item) => item.type === "compaction" && item.status === "completed",
  );
  const compaction = history[compactedAt];
  const compactedOrdinal = compaction === undefined ? 0 : ordinalOf(compaction.runId);

  const split: Split = {
    userMessages: 0,
    agentReplies: 0,
    toolCalls: 0,
    attachments: 0,
    summary: 0,
  };
  if (compaction?.type === "compaction") {
    split.summary += estimateTextTokens(compaction.summary ?? "");
  }
  for (const { handoff, ordinal } of handoffs) {
    if (ordinal < freshFrom || ordinal <= compactedOrdinal) continue;
    if (handoff.history === undefined) {
      split.summary += estimateTextTokens(handoff.summaryText);
      continue;
    }
    const delivered =
      handoff.delivery === undefined ? undefined : new Set(handoff.delivery.itemIds);
    for (const message of handoff.history.messages) {
      if (delivered?.has(message.itemId) !== false) addHistoricalMessage(split, message);
    }
  }
  for (const item of history.slice(compactedAt + 1)) addItem(split, item);
  return split;
}
