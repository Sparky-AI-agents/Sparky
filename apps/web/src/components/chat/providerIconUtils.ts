import type { ProviderDriverKind } from "@sparky/contracts";
import { resolveModelShortName } from "@sparky/client-runtime/provider-clients";
import {
  CerebrasLogo,
  ClaudeAI,
  FireworksAI,
  Gemini,
  GroqLogo,
  Icon,
  OllamaIcon,
  OpenAI,
  OpenCodeLogo,
} from "../Icons";

export type ModelEsque = {
  slug: string;
  name: string;
  shortName?: string | undefined;
  subProvider?: string | undefined;
  aliases?: ReadonlyArray<string> | undefined;
  isDefault?: boolean | undefined;
  badge?: "new" | undefined;
  isLegacy?: boolean | undefined;
  isUnavailable?: boolean | undefined;
};

export type ModelProviderPresentation = {
  label: string;
  Icon: Icon;
};

/* oxlint-disable sparky/no-untranslated-copy -- vendor brand names, which read the same in every language */
const MODEL_PROVIDER_PRESENTATION_BY_LABEL: Readonly<Record<string, ModelProviderPresentation>> = {
  Claude: { label: "Claude", Icon: ClaudeAI },
  "Claude Code": { label: "Claude Code", Icon: ClaudeAI },
  Google: { label: "Google", Icon: Gemini },
  OpenAI: { label: "OpenAI", Icon: OpenAI },
  "OpenAI Codex": { label: "OpenAI Codex", Icon: OpenAI },
  Fireworks: { label: "Fireworks", Icon: FireworksAI },
  "Ollama Cloud": { label: "Ollama Cloud", Icon: OllamaIcon },
  Cerebras: { label: "Cerebras", Icon: CerebrasLogo },
  Groq: { label: "Groq", Icon: GroqLogo },
  OpenCode: { label: "OpenCode", Icon: OpenCodeLogo },
};
/* oxlint-enable sparky/no-untranslated-copy */

/** Resolve the actual model vendor, rather than the Sparky runtime serving it. */
export function getModelProviderPresentation(
  model: Pick<ModelEsque, "slug" | "subProvider">,
): ModelProviderPresentation | null {
  const subProvider = model.subProvider?.trim();
  if (subProvider) {
    const exact = MODEL_PROVIDER_PRESENTATION_BY_LABEL[subProvider];
    if (exact) return exact;
  }

  const slug = model.slug.toLowerCase();
  if (slug.startsWith("fireworks/")) {
    return MODEL_PROVIDER_PRESENTATION_BY_LABEL.Fireworks ?? null;
  }
  if (slug.startsWith("ollama-cloud/")) {
    return MODEL_PROVIDER_PRESENTATION_BY_LABEL["Ollama Cloud"] ?? null;
  }
  if (slug.startsWith("anthropic/") || slug.startsWith("claude")) {
    return MODEL_PROVIDER_PRESENTATION_BY_LABEL.Claude ?? null;
  }
  if (slug.startsWith("google/") || slug.startsWith("gemini")) {
    return MODEL_PROVIDER_PRESENTATION_BY_LABEL.Google ?? null;
  }
  if (slug.startsWith("openai-codex/")) {
    return MODEL_PROVIDER_PRESENTATION_BY_LABEL["OpenAI Codex"] ?? null;
  }
  if (slug.startsWith("openai/") || slug.startsWith("gpt-")) {
    return MODEL_PROVIDER_PRESENTATION_BY_LABEL.OpenAI ?? null;
  }
  return null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripLeadingQualifier(value: string, qualifier: string | null | undefined): string {
  const trimmedQualifier = qualifier?.trim();
  if (!trimmedQualifier) {
    return value;
  }

  const pattern = new RegExp(`^${escapeRegExp(trimmedQualifier)}(?:\\s*[.:/-]\\s*|\\s+)`, "iu");
  return value.replace(pattern, "").trim() || value;
}

export function getDisplayModelName(
  model: ModelEsque,
  options?: { preferShortName?: boolean },
): string {
  const name = options?.preferShortName && model.shortName ? model.shortName : model.name;
  return stripLeadingQualifier(name, model.subProvider);
}

export function getTriggerDisplayModelName(
  model: ModelEsque,
  driverKind: ProviderDriverKind | null | undefined,
): string {
  const shortName = resolveModelShortName(model, driverKind);
  return getDisplayModelName({ ...model, shortName }, { preferShortName: true });
}
