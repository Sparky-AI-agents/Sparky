import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  OrchestrationV2ThreadTokenUsage,
  OrchestrationV2TokenUsageSplit,
  ThreadId,
} from "@sparky/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { threadTokenUsage } from "../../state/threads";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

type TokenUsage = OrchestrationV2ThreadTokenUsage;
type TokenModel = TokenUsage["models"][number];

function splitTotal(split: OrchestrationV2TokenUsageSplit): number {
  return split.newInputTokens + split.cachedInputTokens + split.outputTokens;
}

function UsageRow({
  label,
  value,
  className = "py-1",
  valueClassName = "text-muted-foreground",
}: {
  readonly label: ReactNode;
  readonly value: string;
  readonly className?: string;
  readonly valueClassName?: string;
}) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3 px-2", className)}>
      <span className="min-w-0 truncate text-foreground">{label}</span>
      <span className={cn("shrink-0 tabular-nums", valueClassName)}>{value}</span>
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
  if (row.status === "unavailable") return <UsageRow label={name} value={gt`Not reported`} />;
  const tokens = splitTotal(row.usage);
  const share = total > 0 ? Math.round((tokens / total) * 100) : 0;
  const { newInputTokens, cachedInputTokens, outputTokens } = row.usage;
  return (
    <Collapsible>
      <CollapsibleTrigger render={<ThreadDetailsControl />} className="group/token-model">
        <span className="min-w-0 truncate text-foreground">{name}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">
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
  return (
    <ThreadDetailsSection headingId="thread-details-tokens-heading" title={gt`Tokens used`}>
      {usage === null ? (
        <p className="px-2 text-muted-foreground">{gt`Could not load token usage.`}</p>
      ) : usage.status === "unavailable" ? (
        <UsageRow label={gt`Total`} value={gt`Not reported`} />
      ) : (
        <>
          <UsageRow
            label={gt`Total`}
            value={formatContextWindowTokens(usage.total, locale)}
            valueClassName="text-foreground"
          />
          {usage.status === "partial" ? (
            <p className="px-2 pb-1 text-muted-foreground">
              {gt`Some turns did not report their usage, so this total is only partly known.`}
            </p>
          ) : null}
          {usage.models.map((row) => (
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
          {usage.subagents.length > 0 ? (
            <div className="px-2 pt-1 pb-0.5 text-muted-foreground">
              {gt`Subagents, included above`}
            </div>
          ) : null}
          {usage.subagents.map((subagent) => (
            <UsageRow
              key={subagent.subagentId}
              className="py-0.5"
              label={
                <>
                  <span className="me-1.5 text-3xs text-muted-foreground">{gt`Subagent`}</span>
                  {subagent.title ?? gt`Untitled`}
                </>
              }
              value={
                subagent.status === "unavailable"
                  ? gt`Not reported`
                  : formatContextWindowTokens(splitTotal(subagent.usage), locale)
              }
            />
          ))}
        </>
      )}
    </ThreadDetailsSection>
  );
}
