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
interface Tally {
  readonly statuses: Status[];
  usage: Split;
}

const EMPTY_SPLIT: Split = { newInputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };

function newTally(): Tally {
  return { statuses: [], usage: EMPTY_SPLIT };
}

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

function combine(statuses: ReadonlyArray<Status>): Status {
  if (statuses.every((status) => status === "unavailable")) return "unavailable";
  return statuses.every((status) => status === "complete") ? "complete" : "partial";
}

function record(tally: Tally, status: Status, split: Split): void {
  tally.statuses.push(status);
  tally.usage = addSplit(tally.usage, split);
}

/** Claude can name several models on one turn, which cannot be split, so they share a key. */
function modelOf(usage: TurnTokenUsage): string | null {
  const names = [...new Set(usage.models ?? [])].sort();
  return names.length === 0 ? null : names.join(" + ");
}

export function summarizeThreadTokenUsage(input: {
  readonly turns: ReadonlyArray<TokenUsageTurn>;
  readonly subagents: ReadonlyArray<TokenUsageSubagent>;
}): OrchestrationV2ThreadTokenUsage {
  const models = new Map<string | null, Tally>();
  const subagentTallies = new Map<ThreadId, Tally>();
  const statuses: Status[] = [];
  const owner = new Map<ThreadId, TokenUsageSubagent>();
  for (const subagent of input.subagents) {
    if (subagent.childThreadId !== null) owner.set(subagent.childThreadId, subagent);
  }
  let unattributedTokens = 0;
  for (const turn of input.turns) {
    const { usage } = turn;
    if (usage === undefined) {
      statuses.push("unavailable");
      continue;
    }
    const status = turnStatus(usage);
    const split = turnSplit(usage);
    statuses.push(status);
    unattributedTokens +=
      (usage.otherUsage?.inputTokens ?? 0) + (usage.otherUsage?.outputTokens ?? 0);
    const model = modelOf(usage);
    let modelTally = models.get(model);
    if (modelTally === undefined) {
      modelTally = newTally();
      models.set(model, modelTally);
    }
    record(modelTally, status, split);
    // Child turns are the subagent's own; the parent's ledger residual is `unattributedTokens`.
    const childThreadId = owner.get(turn.threadId)?.childThreadId ?? null;
    if (childThreadId !== null) {
      let subagentTally = subagentTallies.get(childThreadId);
      if (subagentTally === undefined) {
        subagentTally = newTally();
        subagentTallies.set(childThreadId, subagentTally);
      }
      record(subagentTally, status, split);
    }
  }

  const modelRows = [...models]
    .map(([model, tally]) => ({
      model,
      status: combine(tally.statuses),
      usage: tally.usage,
    }))
    .sort(
      (left, right) =>
        splitTotal(right.usage) - splitTotal(left.usage) ||
        (left.model ?? "").localeCompare(right.model ?? ""),
    );
  const modelTotal = modelRows.reduce((sum, row) => sum + splitTotal(row.usage), 0);

  return {
    status: combine(statuses),
    total: modelTotal + unattributedTokens,
    unattributedTokens,
    models: modelRows,
    subagents: input.subagents.map((subagent) => {
      const tally =
        subagent.childThreadId === null ? undefined : subagentTallies.get(subagent.childThreadId);
      return {
        subagentId: subagent.subagentId,
        title: subagent.title,
        status: tally === undefined ? "unavailable" : combine(tally.statuses),
        usage: tally?.usage ?? EMPTY_SPLIT,
      };
    }),
  };
}
