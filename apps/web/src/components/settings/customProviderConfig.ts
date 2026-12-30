import { msg } from "gt-react";

// A custom endpoint is an OpenCode provider instance: its config names the address and the models,
// and the key is read from an instance variable, so no key is ever written into the config.

export const CUSTOM_API_KINDS = [
  {
    id: "openai-compatible",
    label: msg("OpenAI-compatible chat"),
    package: "@opencode/ai/providers/openai-compatible",
  },
  {
    id: "openai-responses",
    label: msg("OpenAI responses"),
    package: "@opencode/ai/providers/openai",
  },
  { id: "anthropic", label: msg("Anthropic"), package: "@opencode/ai/providers/anthropic" },
  { id: "gemini", label: msg("Gemini"), package: "@opencode/ai/providers/google" },
] as const;

export type CustomApiKind = (typeof CUSTOM_API_KINDS)[number]["id"];

export interface CustomModelDraft {
  readonly id: string;
  readonly images: boolean;
  readonly context?: number;
}

interface CustomProviderPreset {
  readonly id: string;
  readonly name: string;
  readonly kind: CustomApiKind;
  readonly address: string;
  readonly needsKey: boolean;
  readonly models: ReadonlyArray<CustomModelDraft>;
}

export const CUSTOM_PROVIDER_PRESETS: ReadonlyArray<CustomProviderPreset> = [
  {
    id: "nipux",
    name: "Nipux",
    kind: "openai-compatible",
    address: "https://api.nipux.com/v1",
    needsKey: true,
    models: [{ id: "blitz-1", images: true, context: 262_144 }],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    kind: "openai-compatible",
    address: "https://openrouter.ai/api/v1",
    needsKey: true,
    models: [],
  },
  {
    id: "ollama",
    name: "Ollama",
    kind: "openai-compatible",
    address: "http://127.0.0.1:11434/v1",
    needsKey: false,
    models: [],
  },
  {
    id: "lmstudio",
    name: "LM Studio",
    kind: "openai-compatible",
    address: "http://127.0.0.1:1234/v1",
    needsKey: false,
    models: [],
  },
];

/** The instance variable that holds the key. Its name follows the instance, so keys never clash. */
export function keyVariableName(instanceId: string): string {
  return `${instanceId.replace(/[^A-Za-z0-9]/g, "_").toUpperCase()}_API_KEY`;
}

/** The address as the endpoint should be called, or null when it is not an http(s) address. */
export function cleanAddress(address: string): string | null {
  const trimmed = address.trim().replace(/\/+$/, "");
  try {
    const url = new URL(trimmed);
    return url.protocol === "http:" || url.protocol === "https:" ? trimmed : null;
  } catch {
    return null;
  }
}

/** The OpenCode config for one endpoint. `keyVariable` names the instance variable with the key. */
export function buildCustomProviderConfig(input: {
  readonly instanceId: string;
  readonly kind: CustomApiKind;
  readonly address: string;
  readonly models: ReadonlyArray<CustomModelDraft>;
  readonly keyVariable: string | null;
}): string {
  const kind =
    CUSTOM_API_KINDS.find((candidate) => candidate.id === input.kind) ?? CUSTOM_API_KINDS[0];
  const settings: Record<string, string> = { baseURL: input.address };
  if (input.keyVariable !== null) settings.apiKey = `{env:${input.keyVariable}}`;
  const models = Object.fromEntries(
    input.models.map((model) => [
      model.id,
      {
        name: model.id,
        ...(model.context !== undefined ? { limit: { context: model.context } } : {}),
        modalities: { input: model.images ? ["text", "image"] : ["text"], output: ["text"] },
      },
    ]),
  );
  return JSON.stringify({
    providers: { [input.instanceId]: { package: kind.package, settings, models } },
  });
}
