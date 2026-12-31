import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  OrchestrationV2ThreadTokenUsage,
  OrchestrationV2TokenUsageSplit,
  ThreadId,
} from "@sparky/contracts";
import { AsyncResult } from "effect/reactivity";
import { ChevronDownIcon } from "lucide-react";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { threadTokenUsage } from "../../state/threads";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { THREAD_DETAILS_PANEL_CHEVRON_CLASS } from "./threadDetailsPanelStyles";

type TokenUsage = OrchestrationV2ThreadTokenUsage;
type TokenModel = TokenUsage["models"][number];
type TokenRow = {
  readonly status: TokenUsage["status"];
  readonly usage: OrchestrationV2TokenUsageSplit;
};

function splitTotal(split: OrchestrationV2TokenUsageSplit): number {
  return split.newInputTokens + split.cachedInputTokens + split.outputTokens;
}

/** A model or subagent that reported no tokens is left out, not shown as zero. */
function usedTokens(row: TokenRow): boolean {
  return row.status !== "unavailable" && splitTotal(row.usage) > 0;
}

function UsageRow({ label, value }: { readonly label: ReactNode; readonly value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-2.5">
      <span className="min-w-0 truncate text-foreground">{label}</span>
      <span className="shrink-0 tabular-nums text-muted-foreground">{value}</span>
    </div>
  );
}

function ModelRow({
  row,
  total,
  locale,
}: {
  readonly row: TokenModel;
  readonly total: number;
  readonly locale: string | undefined;
}) {
  const gt = useGT();
  const name = row.model ?? gt`Model not reported`;
  const tokens = splitTotal(row.usage);
  const share = total > 0 ? Math.round((tokens / total) * 100) : 0;
  const { newInputTokens, cachedInputTokens, outputTokens } = row.usage;
  return (
    <Collapsible>
      <CollapsibleTrigger
        render={<ThreadDetailsControl />}
        className="group/token-model text-xs font-normal"
      >
        <span className="min-w-0 truncate text-foreground">{name}</span>
        <span className="ms-auto shrink-0 tabular-nums text-muted-foreground">
          {`${formatContextWindowTokens(tokens, locale)} · ${share}%`}
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 px-4 pb-1 tabular-nums">
          <dt className="text-muted-foreground">{gt`New input`}</dt>
          <dd className="text-foreground/80">
            {formatContextWindowTokens(newInputTokens, locale)}
          </dd>
          <dt className="text-muted-foreground">{gt`Cached input`}</dt>
          <dd className="text-foreground/80">
            {formatContextWindowTokens(cachedInputTokens, locale)}
          </dd>
          <dt className="text-muted-foreground">{gt`Output`}</dt>
          <dd className="text-foreground/80">{formatContextWindowTokens(outputTokens, locale)}</dd>
        </dl>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** Tokens a chat used, split by model, with its subagents. Read only while the panel shows it. */
export function ThreadDetailsTokenUsage({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const result = useAtomValue(threadTokenUsage({ environmentId, input: { threadId } }));
  const usage = AsyncResult.getOrElse(result, () => null);
  if (usage === null && !AsyncResult.isFailure(result)) return null;
  if (usage !== null && (usage.status === "unavailable" || usage.total === 0)) return null;
  return (
    <ThreadDetailsSection
      headingId="thread-details-tokens-heading"
      title={gt`Tokens used`}
      showHeading={false}
    >
      {usage === null ? (
        <p className="px-2.5 text-xs text-muted-foreground">{gt`Could not load token usage.`}</p>
      ) : (
        <Collapsible>
          <CollapsibleTrigger render={<ThreadDetailsControl />} className="group/token-usage">
            <span className="min-w-0 truncate text-foreground">{gt`Tokens used`}</span>
            <span className="ms-auto flex shrink-0 items-center gap-1.5">
              <span className="tabular-nums text-muted-foreground">
                {formatContextWindowTokens(usage.total, locale)}
              </span>
              <ChevronDownIcon
                aria-hidden
                className={cn(
                  THREAD_DETAILS_PANEL_CHEVRON_CLASS,
                  "-rotate-90 transition-transform group-aria-expanded/token-usage:rotate-0 motion-reduce:transition-none rtl:group-aria-[expanded=false]/token-usage:rotate-90",
                )}
              />
            </span>
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <div className="flex flex-col gap-0.5 pb-1 text-xs">
              {usage.models.filter(usedTokens).map((row) => (
                <ModelRow
                  key={row.model ?? "unreported"}
                  row={row}
                  total={usage.total}
                  locale={locale}
                />
              ))}
              {usage.unattributedTokens > 0 ? (
                <UsageRow
                  label={gt`Native subagents and compaction`}
                  value={formatContextWindowTokens(usage.unattributedTokens, locale)}
                />
              ) : null}
              {usage.subagents.filter(usedTokens).map((subagent) => (
                <UsageRow
                  key={subagent.subagentId}
                  label={
                    <>
                      <span className="me-1.5 text-3xs text-muted-foreground">{gt`Subagent`}</span>
                      {subagent.title ?? gt`Untitled`}
                    </>
                  }
                  value={formatContextWindowTokens(splitTotal(subagent.usage), locale)}
                />
              ))}
              {usage.status === "partial" ? (
                <p className="px-2.5 pt-1 text-muted-foreground">
                  {gt`Some usage was not reported.`}
                </p>
              ) : null}
            </div>
          </CollapsiblePanel>
        </Collapsible>
      )}
    </ThreadDetailsSection>
  );
}
