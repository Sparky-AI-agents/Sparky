import { useAtomValue } from "@effect/atom-react";
import { AuthDiagnosticsReadScope, type EnvironmentId, type ServerConfig } from "@sparky/contracts";
import { makeWindow } from "@sparky/shared/usageFormat";
import { formatResetsIn } from "@sparky/shared/usageLimitsCopy";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { PreviewCard, PreviewCardPopup } from "../ui/preview-card";
import { LimitWindows } from "../usage/UsageLimits";
import { composerFloatingLayerProps } from "./composerEventScope";
import {
  describeModelFeatures,
  outputRatesByModel,
  relativeModelCost,
  resolveModelLimits,
} from "./ModelStatsCard.logic";
import { getDisplayModelName, type ModelEsque } from "./providerIconUtils";

const NO_CONFIG_ATOM = Atom.make<ServerConfig | null>(null);
const COST_HISTORY_DAYS = 30;
/** Price ratios barely move, so any scan from the last day will do. */
const COST_MAX_STALE_MS = 24 * 60 * 60_000;

/** The model row the pointer or keyboard is on. */
export type ModelStatsTarget = { readonly slug: string; readonly row: HTMLElement };

/**
 * Stats for the highlighted row of one provider's model list. Mounted with the list, so usage
 * history is read once per opening and a hover only reads what is loaded.
 */
export function ModelStatsCard(props: {
  environmentId: EnvironmentId | null;
  instance: ProviderInstanceEntry;
  models: ReadonlyArray<ModelEsque>;
  target: ModelStatsTarget | null;
}) {
  const canReadUsage = useEnvironmentScope(props.environmentId, AuthDiagnosticsReadScope);
  const history = useEnvironmentQuery(
    canReadUsage && props.environmentId !== null
      ? serverEnvironment.usageSummary({
          environmentId: props.environmentId,
          input: { ...makeWindow(COST_HISTORY_DAYS), maxStaleMs: COST_MAX_STALE_MS },
        })
      : null,
  );
  const model = props.models.find((candidate) => candidate.slug === props.target?.slug);
  if (!props.target || !model) return null;
  return (
    <PreviewCard open>
      <PreviewCardPopup
        anchor={props.target.row}
        side="inline-end"
        sideOffset={8}
        {...composerFloatingLayerProps}
      >
        <ModelStats
          environmentId={props.environmentId}
          instance={props.instance}
          model={model}
          models={props.models}
          rates={outputRatesByModel(history.data?.buckets ?? [])}
        />
      </PreviewCardPopup>
    </PreviewCard>
  );
}

function ModelStats(props: {
  environmentId: EnvironmentId | null;
  instance: ProviderInstanceEntry;
  model: ModelEsque;
  models: ReadonlyArray<ModelEsque>;
  rates: ReadonlyMap<string, number>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const config = useAtomValue(
    props.environmentId === null
      ? NO_CONFIG_ATOM
      : serverEnvironment.configValueAtom(props.environmentId),
  );
  const limits = resolveModelLimits({
    provider: props.instance.snapshot,
    model: props.model.slug,
    providers: config?.providers ?? [props.instance.snapshot],
    sources: config?.usageLimitSources ?? [],
    now,
    resolve: messages,
  });
  const reset = limits.reopens ? formatResetsIn(limits.reopens, now, messages) : null;
  const status = props.model.isUnavailable
    ? gt`Unavailable`
    : limits.availability === "ready"
      ? gt`Ready to use`
      : limits.availability === "low"
        ? gt`Running low`
        : limits.availability === "reached"
          ? reset
            ? gt`Limit reached, ${{ reset }}`
            : gt`Limit reached`
          : gt`Limits unknown`;

  const serverModel = props.instance.models.find((entry) => entry.slug === props.model.slug);
  const features = serverModel ? describeModelFeatures(serverModel) : null;
  const cost = relativeModelCost(props.model.slug, props.models, props.rates);
  const rows = [
    cost
      ? {
          label: gt`Usage cost`,
          value:
            cost.kind === "lowest"
              ? gt`Lowest of the models you've used`
              : gt`${{ multiple: cost.multiple }}× the price of ${{ model: cost.baseline }}`,
        }
      : null,
    features?.context
      ? { label: gt({ context: "model context window size" })`Context`, value: features.context }
      : null,
    features?.effort
      ? { label: gt({ context: "reasoning effort levels" })`Effort`, value: features.effort }
      : null,
    features?.fastMode ? { label: gt`Fast mode`, value: gt`Available` } : null,
    features?.audioInput ? { label: gt`Audio input`, value: gt`Supported` } : null,
  ].filter((row) => row !== null);

  return (
    <div className="flex w-80 max-w-full flex-col gap-2 p-3 text-xs">
      <p className="font-medium text-sm">{status}</p>
      <p className="truncate text-muted-foreground">{getDisplayModelName(props.model)}</p>
      {props.model.isUnavailable ? null : limits.windows.length > 0 ? (
        <LimitWindows
          compact
          driver={props.instance.driverKind}
          accentColor={props.instance.accentColor}
          windows={limits.windows}
          now={now}
        />
      ) : limits.notice ? (
        <p className="text-muted-foreground">{limits.notice}</p>
      ) : null}
      {rows.length > 0 ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 border-t border-border/70 pt-2">
          {rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="text-right">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
