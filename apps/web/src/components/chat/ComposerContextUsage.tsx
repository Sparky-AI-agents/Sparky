import type { ContextWindowSnapshot } from "@sparky/client-runtime/state/context-window";
import type { OrchestrationV2ProviderTurnTokenUsage } from "@sparky/contracts";
import { useGT, useMessages } from "gt-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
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
};

function swatchClassName(category: ContextCategories[number]) {
  if (category.kind === "free") return "bg-muted";
  if (category.kind !== "used") return "bg-muted-foreground/35";
  return CATEGORY_COLORS[category.id ?? ""] ?? "bg-muted-foreground";
}

/** How full the thread's context window is, opening to what fills it. */
export function ComposerContextUsage(props: {
  usage: ContextWindowSnapshot | null;
  categories: ContextCategories | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const composerMenuProps = useComposerMenuProps();
  const { usage, categories } = props;
  const maxTokens = usage?.maxTokens ?? 0;
  if (!usage || usage.usedPercentage === null || maxTokens <= 0) return null;
  const used = Math.round(Math.max(0, Math.min(100, usage.usedPercentage)));
  const percentOfWindow = (tokens: number) => (tokens / maxTokens) * 100;
  const percentFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const threshold = usage.autoCompactThreshold ?? 0;

  return (
    <Popover>
      <PopoverTrigger
        render={<ComposerControl size="sm" />}
        className="shrink-0 tabular-nums"
        aria-label={gt`Context: ${{ used }}% used`}
      >
        {used}%
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" width="md" {...composerMenuProps}>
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
          ) : (
            <p className="text-muted-foreground text-xs">
              {gt`The breakdown appears after Claude's next reply.`}
            </p>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
