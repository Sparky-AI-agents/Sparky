import type { OrchestrationV2ProviderTurnTokenUsage } from "@sparky/contracts";

/**
 * Rows that add up to the provider's reported total, followed by the free space. Parts larger than
 * the total scale down to it, and whatever they leave over goes to `rest`.
 */
export function fitContextCategories(input: {
  readonly parts: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly tokens: number;
  }>;
  readonly rest: { readonly id: string; readonly name: string };
  readonly freeName: string;
  readonly usedTokens: number;
  readonly maxTokens: number;
}): NonNullable<OrchestrationV2ProviderTurnTokenUsage["categories"]> {
  const total = input.parts.reduce((sum, part) => sum + part.tokens, 0);
  const scale = total > input.usedTokens ? input.usedTokens / total : 1;
  const parts = input.parts.map((part) => ({ ...part, tokens: Math.floor(part.tokens * scale) }));
  const restTokens = input.usedTokens - parts.reduce((sum, part) => sum + part.tokens, 0);
  return parts
    .concat({ ...input.rest, tokens: restTokens })
    .filter((part) => part.tokens > 0)
    .map((part) => ({ ...part, kind: "used" as const }))
    .concat<NonNullable<OrchestrationV2ProviderTurnTokenUsage["categories"]>[number]>({
      name: input.freeName,
      tokens: Math.max(0, input.maxTokens - input.usedTokens),
      kind: "free",
    });
}
