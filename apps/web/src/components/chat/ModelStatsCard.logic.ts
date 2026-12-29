import {
  isReasoningControl,
  selectableProviderOptionChoices,
  serviceTierSpeed,
} from "@sparky/client-runtime/model-traits";
import type {
  ServerProvider,
  ServerProviderModel,
  ServerProviderUsageWindow,
  UsageBucket,
  UsageLimitSourceSnapshots,
} from "@sparky/contracts";
import { planUsageWindows, remainingPercent, windowLimitsModel } from "@sparky/shared/usageLimits";
import { limitsNotice } from "@sparky/shared/usageLimitsCopy";

import type { MessageResolver } from "../../i18n/messages";
import {
  nextPoolReset,
  resolveThreadDetailsLimits,
  resolveThreadHttpQuotas,
} from "./ThreadDetailsUsage.logic";

const LOW_REMAINING_PERCENT = 10;

/** Cursor's own models spend either allowance, so one empty allowance does not stop them. */
function spendsEitherPool(provider: ServerProvider, model: string): boolean {
  return provider.driver === "cursor" && /^(auto|default|grok|composer)/.test(model);
}

/** The same scoping `exhaustedUsageWindow` applies, for showing every limit a model spends. */
function windowsForModel(
  provider: ServerProvider,
  model: string,
  reported: ReadonlyArray<ServerProviderUsageWindow>,
): ReadonlyArray<ServerProviderUsageWindow> {
  const windows = planUsageWindows(provider.driver, reported);
  const has = (id: string) => windows.some((window) => window.id === id);
  return windows.filter((window) => {
    if (window.modelIds && !window.modelIds.includes(model)) return false;
    if (window.providerIds && !window.providerIds.includes(model.split("/")[0] ?? "")) return false;
    switch (provider.driver) {
      case "claudeAgent":
        // The monthly spend cap covers extra usage when the account has plan windows.
        if (window.id === "monthly_spend") return !has("five_hour") && !has("seven_day");
        return windowLimitsModel(window, model);
      case "cursor":
        if (window.id === "totalPercentUsed")
          return !(has("apiPercentUsed") && has("autoPercentUsed"));
        return window.id !== "autoPercentUsed" || spendsEitherPool(provider, model);
      case "antigravity": {
        const slug = provider.models.find((entry) => entry.aliases?.includes(model))?.slug ?? model;
        const family = slug.match(/^(gemini|claude|gpt)-/)?.[1];
        const pool = window.id.match(/^(gemini|3p)-/)?.[1];
        return !pool || !family || (pool === "gemini") === (family === "gemini");
      }
      case "opencode":
        return !window.id.startsWith("go_") || model.startsWith("opencode-go/");
      default:
        return true;
    }
  });
}

type ModelAvailability = "ready" | "low" | "reached" | "unknown";

export function resolveModelLimits(input: {
  readonly provider: ServerProvider;
  readonly model: string;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly sources: UsageLimitSourceSnapshots;
  readonly now: number;
  readonly resolve?: MessageResolver;
}): {
  readonly availability: ModelAvailability;
  /** The window whose reset makes the model usable again. */
  readonly reopens: ServerProviderUsageWindow | null;
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
  readonly notice: string | null;
} {
  const { provider, model, sources, now } = input;
  const resolved = resolveThreadDetailsLimits(
    provider.instanceId,
    model,
    input.providers,
    sources,
    now,
  );
  const notice =
    resolved?.kind === "instance" ? limitsNotice(resolved.limits, input.resolve) : null;
  const reported: ReadonlyArray<ServerProviderUsageWindow> =
    !resolved || notice
      ? []
      : resolved.kind === "instance"
        ? resolved.limits.windows
        : resolved.windows.flatMap((pool) => {
            const first = pool.members[0]?.window;
            if (!first) return [];
            const reset = nextPoolReset(pool, now);
            const { resetsAt: _resetsAt, windowDurationMins: _duration, ...scope } = first;
            return [
              {
                ...scope,
                label: pool.label,
                usedPercent: pool.usedPercent,
                ...(reset ? { resetsAt: new Date(reset.at).toISOString() } : {}),
              },
            ];
          });
  const windows = [
    ...windowsForModel(provider, model, reported),
    ...resolveThreadHttpQuotas(provider.instanceId, sources).map(({ key, window }) => ({
      ...window,
      id: key,
    })),
  ];
  const result = (availability: ModelAvailability, reopens: ServerProviderUsageWindow | null) => ({
    availability,
    reopens,
    windows,
    notice,
  });
  if (windows.length === 0) return result("unknown", null);

  const either = spendsEitherPool(provider, model);
  const lapsed = (window: ServerProviderUsageWindow) =>
    window.resetsAt !== undefined && Date.parse(window.resetsAt) <= now;
  const spent = windows.filter((window) => window.usedPercent >= 100 && !lapsed(window));
  if (either ? spent.length === windows.length : spent.length > 0) {
    // With several empty windows the last reset reopens the model; with either pool, the first.
    const timed = spent
      .filter((window) => window.resetsAt !== undefined)
      .toSorted((a, b) => Date.parse(a.resetsAt!) - Date.parse(b.resetsAt!));
    const reopens = either ? timed[0] : timed.length === spent.length ? timed.at(-1) : undefined;
    return result("reached", reopens ?? null);
  }
  // An empty window past its reset has not been read since, so its state is not known.
  if (!either && windows.some((window) => window.usedPercent >= 100 && lapsed(window)))
    return result("unknown", null);
  const low = (window: ServerProviderUsageWindow) =>
    remainingPercent(window) <= LOW_REMAINING_PERCENT;
  return result((either ? windows.every(low) : windows.some(low)) ? "low" : "ready", null);
}

export function describeModelFeatures(model: ServerProviderModel) {
  const descriptors = model.capabilities?.optionDescriptors ?? [];
  const selects = descriptors.filter((descriptor) => descriptor.type === "select");
  const labels = (descriptor: (typeof selects)[number] | undefined) =>
    descriptor
      ? selectableProviderOptionChoices(descriptor)
          .map((option) => option.label)
          .join(", ")
      : "";
  return {
    context: labels(selects.find((descriptor) => descriptor.id === "contextWindow")),
    effort: labels(selects.find(isReasoningControl)),
    fastMode: descriptors.some((descriptor) =>
      descriptor.type === "boolean"
        ? descriptor.id === "fastMode"
        : descriptor.id === "serviceTier" &&
          descriptor.options.some((option) => serviceTierSpeed(option) !== null),
    ),
    audioInput: model.supportsAudioInput === true,
  };
}

/** Usage history names the model a request ran on, without context suffixes or release dates. */
const usageModelKey = (model: string) =>
  model
    .toLowerCase()
    .replace(/\[1m\]$/, "")
    .replace(/-\d{8}$/, "");

/** USD per output token at standard speed, from the priced records in usage history. */
export function outputRatesByModel(
  buckets: ReadonlyArray<UsageBucket>,
): ReadonlyMap<string, number> {
  const sums = new Map<string, { cost: number; tokens: number }>();
  for (const bucket of buckets) {
    const categories = bucket.categoryCostUsd;
    if (!categories || bucket.unpricedRecords > 0 || bucket.totals.outputTokens === 0) continue;
    const total =
      categories.input + categories.cacheRead + categories.cacheWrite + categories.output;
    if (total <= 0) continue;
    const key = usageModelKey(bucket.model);
    const sum = sums.get(key) ?? { cost: 0, tokens: 0 };
    sum.cost += categories.output * ((total - (bucket.speedPremiumUsd ?? 0)) / total);
    sum.tokens += bucket.totals.outputTokens;
    sums.set(key, sum);
  }
  return new Map(
    [...sums].flatMap(([key, { cost, tokens }]) => (cost > 0 ? [[key, cost / tokens]] : [])),
  );
}

type RelativeModelCost =
  | { readonly kind: "lowest" }
  | { readonly kind: "multiple"; readonly multiple: number; readonly baseline: string };

/**
 * How a model's output price compares with the cheapest of its provider's models in usage
 * history. Null when the model, or every other one, has no history to compare.
 */
export function relativeModelCost(
  slug: string,
  models: ReadonlyArray<{
    readonly slug: string;
    readonly name: string;
    readonly aliases?: ReadonlyArray<string> | undefined;
  }>,
  rates: ReadonlyMap<string, number>,
): RelativeModelCost | null {
  const priced = new Map<string, { slug: string; name: string; rate: number }>();
  let ownKey: string | null = null;
  for (const model of models) {
    const key = [model.slug, ...(model.aliases ?? [])]
      .map(usageModelKey)
      .find((candidate) => rates.has(candidate));
    if (key === undefined) continue;
    if (model.slug === slug) ownKey = key;
    if (!priced.has(key))
      priced.set(key, { slug: model.slug, name: model.name, rate: rates.get(key)! });
  }
  const own = ownKey === null ? undefined : priced.get(ownKey);
  if (!own || priced.size < 2) return null;
  const cheapest = [...priced.values()].reduce((low, model) =>
    model.rate < low.rate ? model : low,
  );
  const ratio = own.rate / cheapest.rate;
  // Rates averaged from history differ slightly between models that share a list price.
  if (ratio < 1.05) return { kind: "lowest" };
  return {
    kind: "multiple",
    multiple: ratio < 10 ? Math.round(ratio * 10) / 10 : Math.round(ratio),
    baseline: cheapest.name,
  };
}
