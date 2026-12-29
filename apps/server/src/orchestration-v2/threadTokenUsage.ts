import type {
  NodeId,
  OrchestrationV2ThreadTokenUsage,
  OrchestrationV2TokenUsageSplit,
  OrchestrationV2TokenUsageStatus,
  ThreadId,
  TurnTokenUsage,
} from "@sparky/contracts";

/**
 * Every stored `turnTokenUsage` is one turn's own count, so these sums never add up running
 * totals. A turn's `usage` is undefined when nothing was recorded for it.
 */
export interface TokenUsageTurn {
  readonly threadId: ThreadId;
  readonly usage: TurnTokenUsage | undefined;
}

/** A subagent the chat started. Its own turns live on `childThreadId`, when it has one. */
export interface TokenUsageSubagent {
  readonly subagentId: NodeId;
  readonly childThreadId: ThreadId | null;
  readonly title: string | null;
}

type Status = OrchestrationV2TokenUsageStatus;
type Split = OrchestrationV2TokenUsageSplit;

const EMPTY_SPLIT: Split = { newInputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };

/** Complete only when every count is known; a turn whose native subagents went unmeasured is partial. */
function turnStatus(usage: TurnTokenUsage): Status {
  if (usage.usageStatus === "complete" && (!usage.hasSubagents || usage.otherUsage !== undefined)) {
    return "complete";
  }
  return usage.inputTokens !== undefined || usage.outputTokens !== undefined
    ? "partial"
    : "unavailable";
}

/** Providers count cache reads inside input, so new input is input minus the cached part. */
function turnSplit(usage: TurnTokenUsage): Split {
  const input = usage.inputTokens ?? 0;
  const cached = Math.min(input, usage.cachedInputTokens ?? 0);
  return {
    newInputTokens: input - cached,
    cachedInputTokens: cached,
    outputTokens: usage.outputTokens ?? 0,
  };
}

function addSplit(left: Split, right: Split): Split {
  return {
    newInputTokens: left.newInputTokens + right.newInputTokens,
    cachedInputTokens: left.cachedInputTokens + right.cachedInputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
  };
}

function splitTotal(split: Split): number {
  return split.newInputTokens + split.cachedInputTokens + split.outputTokens;
}

function combine(turns: ReadonlyArray<TokenUsageTurn>): { status: Status; usage: Split } {
  const statuses = turns.map(({ usage }) =>
    usage === undefined ? "unavailable" : turnStatus(usage),
  );
  return {
    status: statuses.every((status) => status === "unavailable")
      ? "unavailable"
      : statuses.every((status) => status === "complete")
        ? "complete"
        : "partial",
    usage: turns.reduce(
      (sum, { usage }) => (usage === undefined ? sum : addSplit(sum, turnSplit(usage))),
      EMPTY_SPLIT,
    ),
  };
}

/** Claude can name several models on one turn, which cannot be split, so they share a key. */
function modelOf(usage: TurnTokenUsage | undefined): string | null {
  const names = [...new Set(usage?.models ?? [])].sort();
  return names.length === 0 ? null : names.join(" + ");
}

export function summarizeThreadTokenUsage(input: {
  readonly turns: ReadonlyArray<TokenUsageTurn>;
  readonly subagents: ReadonlyArray<TokenUsageSubagent>;
}): OrchestrationV2ThreadTokenUsage {
  const reported = input.turns.filter((turn) => turn.usage !== undefined);
  const models = [...Map.groupBy(reported, (turn) => modelOf(turn.usage))]
    .map(([model, turns]) => ({ model, ...combine(turns) }))
    .sort(
      (left, right) =>
        splitTotal(right.usage) - splitTotal(left.usage) ||
        (left.model ?? "").localeCompare(right.model ?? ""),
    );
  // The parent's ledger residual; child turns are the subagent's own.
  const unattributedTokens = reported.reduce(
    (sum, { usage }) =>
      sum + (usage?.otherUsage?.inputTokens ?? 0) + (usage?.otherUsage?.outputTokens ?? 0),
    0,
  );
  const byThread = Map.groupBy(input.turns, (turn) => turn.threadId);

  return {
    status: combine(input.turns).status,
    total: models.reduce((sum, row) => sum + splitTotal(row.usage), unattributedTokens),
    unattributedTokens,
    models,
    subagents: input.subagents.map(({ subagentId, childThreadId, title }) => ({
      subagentId,
      title,
      ...combine((childThreadId === null ? undefined : byThread.get(childThreadId)) ?? []),
    })),
  };
}
