import { useAtomValue } from "@effect/atom-react";
import type { ContextWindowSnapshot } from "@sparky/client-runtime/state/context-window";
import type {
  EnvironmentId,
  OrchestrationV2ProviderTurnTokenUsage,
  ThreadId,
} from "@sparky/contracts";
import { fitContextCategories } from "@sparky/shared/contextBreakdown";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { threadContextEstimate } from "../../state/threads";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { ComposerControl } from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";

export type ContextCategories = NonNullable<OrchestrationV2ProviderTurnTokenUsage["categories"]>;

const CATEGORY_COLORS: Record<string, string> = {
  messages: "bg-info",
  system_tools: "bg-warning",
  system_prompt: "bg-success",
  skills: "bg-update",
  user_messages: "bg-info",
  agent_replies: "bg-success",
  tool_calls: "bg-warning",
  attachments: "bg-update",
  summary: "bg-primary",
};

function swatchClassName(category: ContextCategories[number]) {
  if (category.kind === "free") return "bg-muted";
  if (category.kind !== "used") return "bg-muted-foreground/35";
  return CATEGORY_COLORS[category.id ?? ""] ?? "bg-muted-foreground";
}

/** A circle that fills clockwise from the top. */
function ContextRing({ used }: { used: number }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={cn(
        "-rotate-90",
        used >= 90 ? "text-error" : used >= 80 ? "text-warning" : "text-muted-foreground",
      )}
      strokeWidth="2"
    >
      <circle cx="8" cy="8" r="6" className="stroke-muted-foreground/30" />
      <circle
        cx="8"
        cy="8"
        r="6"
        stroke="currentColor"
        pathLength="100"
        strokeDasharray={`${used} 100`}
      />
    </svg>
  );
}

interface ContextDetailsProps {
  usage: ContextWindowSnapshot;
  used: number;
  maxTokens: number;
}

function ContextDetails({
  usage,
  used,
  maxTokens,
  categories,
  note,
}: ContextDetailsProps & {
  categories?: ContextCategories | undefined;
  note?: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const percentOfWindow = (tokens: number) => (tokens / maxTokens) * 100;
  const percentFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const threshold = usage.autoCompactThreshold ?? 0;

  return (
    <div className="flex flex-col gap-2 text-sm">
      <PopoverTitle>{gt({ context: "context window row label" })`Context`}</PopoverTitle>
      <div className="flex items-baseline justify-between gap-3 tabular-nums">
        <span>{gt`${{ used }}% used`}</span>
        <span className="text-muted-foreground">
          {formatContextWindowTokens(usage.usedTokens, locale)} /{" "}
          {formatContextWindowTokens(maxTokens, locale)}
        </span>
      </div>
      <div className="flex h-1.5 gap-px overflow-hidden rounded-full bg-muted">
        {categories ? (
          categories
            .filter((category) => category.kind === "used")
            .map((category) => (
              <div
                key={category.name}
                className={swatchClassName(category)}
                style={{ width: `${percentOfWindow(category.tokens)}%` }}
              />
            ))
        ) : (
          <div className="bg-info" style={{ width: `${used}%` }} />
        )}
      </div>
      {threshold > 0 ? (
        <p className="text-muted-foreground text-xs">
          {formatContextWindowCompactionMessage(threshold, m, locale)}
        </p>
      ) : null}
      {categories ? (
        <ul className="flex flex-col gap-1 text-xs">
          {categories.map((category) => (
            <li key={category.name} className="flex items-center gap-2 tabular-nums">
              <span
                aria-hidden="true"
                className={cn("size-2 shrink-0 rounded-xs", swatchClassName(category))}
              />
              <span className="min-w-0 flex-1 truncate">{category.name}</span>
              <span className="text-muted-foreground">
                {formatContextWindowTokens(category.tokens, locale)}
              </span>
              <span className="w-12 text-end">
                {category.kind === "deferred"
                  ? null
                  : `${percentFormat.format(percentOfWindow(category.tokens))}%`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {note ? <p className="text-muted-foreground text-xs">{note}</p> : null}
    </div>
  );
}

/** Sparky's own split, for a thread whose provider reports only the total. */
function EstimatedContextDetails({
  environmentId,
  threadId,
  ...details
}: ContextDetailsProps & { environmentId: EnvironmentId; threadId: ThreadId }) {
  const gt = useGT();
  const result = useAtomValue(threadContextEstimate({ environmentId, input: { threadId } }));
  const estimate = AsyncResult.getOrElse(result, () => null);
  if (estimate === null) return <ContextDetails {...details} />;
  const categories = fitContextCategories({
    parts: [
      { id: "user_messages", name: gt`Your messages`, tokens: estimate.userMessages },
      { id: "agent_replies", name: gt`Agent replies`, tokens: estimate.agentReplies },
      { id: "tool_calls", name: gt`Tool calls and output`, tokens: estimate.toolCalls },
      { id: "attachments", name: gt`Files and pictures`, tokens: estimate.attachments },
      { id: "summary", name: gt`Summary of earlier messages`, tokens: estimate.summary },
    ],
    rest: { id: "instructions_tools", name: gt`Instructions and tools` },
    freeName: gt`Free space`,
    usedTokens: details.usage.usedTokens,
    maxTokens: details.maxTokens,
  });
  return (
    <ContextDetails
      {...details}
      categories={categories}
      note={gt`The split is estimated by Sparky.`}
    />
  );
}

/** How full the thread's context window is, opening to what fills it. */
export function ComposerContextUsage(props: {
  usage: ContextWindowSnapshot | null;
  categories: ContextCategories | undefined;
  /** The thread to estimate when the provider reports no split; absent when it cannot be. */
  estimateTarget: { environmentId: EnvironmentId; threadId: ThreadId } | undefined;
}) {
  const gt = useGT();
  const composerMenuProps = useComposerMenuProps();
  const { usage, categories, estimateTarget } = props;
  const maxTokens = usage?.maxTokens ?? 0;
  if (!usage || usage.usedPercentage === null || maxTokens <= 0) return null;
  const used = Math.round(Math.max(0, Math.min(100, usage.usedPercentage)));
  const details = { usage, used, maxTokens };

  return (
    <Popover>
      <PopoverTrigger
        render={<ComposerControl size="sm" />}
        className="w-7 shrink-0 justify-center px-0"
        aria-label={gt`Context: ${{ used }}% used`}
      >
        <ContextRing used={used} />
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" width="md" {...composerMenuProps}>
        {categories === undefined && estimateTarget !== undefined ? (
          <EstimatedContextDetails {...details} {...estimateTarget} />
        ) : (
          <ContextDetails {...details} categories={categories} />
        )}
      </PopoverPopup>
    </Popover>
  );
}
