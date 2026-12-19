import { type M, mSource, msg } from "gt-react";
import {
  type ModelCapabilities,
  type ModelSelection,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ProviderOptionSelection,
  type ScopedThreadRef,
  type ServerProviderModel,
} from "@sparky/contracts";
import {
  buildExplicitProviderOptionSelectionsFromDescriptors,
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
  getProviderOptionDescriptors,
  isClaudeUltrathinkPrompt,
  resolveSelectableModel,
  withImplicitFastModeDefault,
} from "@sparky/shared/model";
import type { ReactNode } from "react";

import type { DraftId } from "../../composerDraftStore";
import { getProviderModelCapabilities, keepsUnavailableModelOptions } from "../../providerModels";
import {
  getReasoningTraitStep,
  getTraitsSectionVisibility,
  type PromptUltrathink,
  TraitsFastModeControl,
  TraitsMenuContent,
  TraitsSliderContent,
  type TraitsSelectionInput,
} from "./TraitsPicker";

type ComposerProviderStateInput = {
  provider: ProviderDriverKind;
  model: string;
  models: ReadonlyArray<ServerProviderModel>;
  promptInjectionState?: ComposerPromptInjectionState;
  modelOptions: ReadonlyArray<ProviderOptionSelection> | null | undefined;
  includePlanAgent?: boolean | undefined;
};

export type ComposerPromptInjectionState = "none" | "ultrathink";

export type ComposerProviderState = {
  provider: ProviderDriverKind;
  promptEffort: string | null;
  modelOptionsForDispatch: ReadonlyArray<ProviderOptionSelection> | undefined;
  composerFrameClassName?: string;
  composerSurfaceClassName?: string;
  modelPickerIconClassName?: string;
};

type ComposerTraitsTarget = {
  provider: ProviderDriverKind;
  instanceId: ProviderInstanceId;
  threadRef?: ScopedThreadRef | undefined;
  draftId?: DraftId | undefined;
  onDraftModelOptionsChange?: () => void;
  model: string;
  models: ReadonlyArray<ServerProviderModel>;
  modelOptions: ReadonlyArray<ProviderOptionSelection> | undefined;
  reportedModelSelection?: ModelSelection | null | undefined;
  promptUltrathink: PromptUltrathink;
  onPromptEdit: (edit: (prompt: string) => string) => void;
  includePlanAgent?: boolean | undefined;
};

/** Everything a traits control needs, as the composer holds it. */
export type TraitsRenderInput = TraitsSelectionInput;

export type FastModeState = {
  supported: boolean;
  enabled: boolean;
};

export function getComposerPromptInjectionState(prompt: string): ComposerPromptInjectionState {
  return isClaudeUltrathinkPrompt(prompt) ? "ultrathink" : "none";
}

function resolveComposerOptionSelections(
  models: ReadonlyArray<ServerProviderModel>,
  model: string,
  provider: ProviderDriverKind,
  modelOptions: ReadonlyArray<ProviderOptionSelection> | null | undefined,
  includePlanAgent: boolean | undefined,
): {
  caps: ModelCapabilities;
  selections: ReadonlyArray<ProviderOptionSelection> | undefined;
} {
  const caps = getProviderModelCapabilities(models, model, provider, includePlanAgent);
  return { caps, selections: withImplicitFastModeDefault(caps, modelOptions) };
}

export function getComposerProviderState(input: ComposerProviderStateInput): ComposerProviderState {
  const {
    provider,
    model,
    models,
    modelOptions,
    promptInjectionState = "none",
    includePlanAgent,
  } = input;
  if (keepsUnavailableModelOptions(provider, model)) {
    if (resolveSelectableModel(provider, model, models) === null) {
      const preservedOptions = modelOptions?.filter(
        (option) => includePlanAgent || option.id !== "agent" || option.value !== "plan",
      );
      return {
        provider,
        promptEffort: null,
        modelOptionsForDispatch:
          preservedOptions && preservedOptions.length > 0 ? preservedOptions : undefined,
      };
    }
  }
  const { caps, selections } = resolveComposerOptionSelections(
    models,
    model,
    provider,
    modelOptions,
    includePlanAgent,
  );
  const descriptors = getProviderOptionDescriptors({ caps, selections });
  const primarySelectDescriptor = descriptors.find(
    (descriptor): descriptor is Extract<(typeof descriptors)[number], { type: "select" }> =>
      descriptor.type === "select",
  );
  const primaryValue = getProviderOptionCurrentValue(primarySelectDescriptor ?? null);
  const promptEffort = typeof primaryValue === "string" ? primaryValue : null;
  const ultrathinkActive =
    (primarySelectDescriptor?.promptInjectedValues?.length ?? 0) > 0 &&
    promptInjectionState === "ultrathink";

  return {
    provider,
    promptEffort,
    modelOptionsForDispatch: buildExplicitProviderOptionSelectionsFromDescriptors(
      descriptors,
      selections,
    ),
    ...(ultrathinkActive
      ? {
          composerFrameClassName: "ultrathink-frame",
          composerSurfaceClassName: "shadow-[0_0_0_1px_rgba(255,255,255,0.07)_inset]",
          modelPickerIconClassName: "ultrathink-chroma",
        }
      : {}),
  };
}

/** The caret stays on the same character when stepping strips a typed Ultrathink prefix. */
export function getComposerReasoningStep(
  input: {
    provider: ProviderDriverKind;
    instanceId: ProviderInstanceId;
    model: string;
    models: ReadonlyArray<ServerProviderModel>;
    modelOptions: ReadonlyArray<ProviderOptionSelection> | null | undefined;
    reportedModelSelection?: ModelSelection | null | undefined;
    prompt: string;
    cursor: number;
    includePlanAgent?: boolean | undefined;
    direction: 1 | -1;
  },
  m: M = mSource,
): {
  prompt: string;
  cursor: number;
  modelOptions: ReadonlyArray<ProviderOptionSelection>;
} | null {
  const { prompt, cursor } = input;
  const { selections } = resolveComposerOptionSelections(
    input.models,
    input.model,
    input.provider,
    input.modelOptions,
    input.includePlanAgent,
  );
  const step = getReasoningTraitStep(
    {
      provider: input.provider,
      instanceId: input.instanceId,
      model: input.model,
      models: input.models,
      modelOptions: selections,
      reportedModelSelection: input.reportedModelSelection,
      prompt,
      includePlanAgent: input.includePlanAgent,
      direction: input.direction,
    },
    m,
  );
  if (!step) return null;
  return {
    prompt: step.prompt,
    cursor: Math.max(0, cursor + step.prompt.length - prompt.length),
    modelOptions: step.modelOptions,
  };
}

/**
 * The composer's traits input with the model's implicit defaults applied, so a pick writes what
 * the composer would send. Null without a draft or thread to persist to.
 */
export function resolveComposerTraitsInput(
  input: ComposerTraitsTarget,
): TraitsSelectionInput | null {
  const { threadRef, draftId, ...rest } = input;
  const { selections } = resolveComposerOptionSelections(
    input.models,
    input.model,
    input.provider,
    input.modelOptions,
    input.includePlanAgent,
  );
  const persistence = threadRef ? { threadRef } : draftId ? { draftId } : null;
  if (!persistence) return null;
  return { ...rest, ...persistence, modelOptions: selections };
}

function hasWritableTarget(input: TraitsRenderInput): boolean {
  return input.threadRef !== undefined || input.draftId !== undefined;
}

function visibilityFor(input: TraitsRenderInput) {
  return getTraitsSectionVisibility({
    provider: input.provider,
    models: input.models,
    model: input.model,
    promptUltrathink: input.promptUltrathink,
    modelOptions: input.modelOptions,
    allowPromptInjectedEffort: input.allowPromptInjectedEffort ?? true,
    includePlanAgent: input.includePlanAgent,
  });
}

export function renderProviderTraitsMenuContent(input: TraitsRenderInput): ReactNode {
  // The picker embeds traits only as nested submenus of the model menu.
  if (!input.nested || !hasWritableTarget(input)) return null;
  return <TraitsMenuContent {...input} />;
}

export function renderProviderTraitsSliderContent(input: TraitsRenderInput): ReactNode {
  if (!hasWritableTarget(input) || !visibilityFor(input).primarySelectDescriptor) return null;
  return <TraitsSliderContent {...input} />;
}

export function renderProviderFastModeControl(
  input: TraitsRenderInput,
  placement: "trigger" | "popup",
): ReactNode {
  if (!hasWritableTarget(input)) return null;
  return <TraitsFastModeControl {...input} placement={placement} />;
}

export function getProviderFastModeState(input: TraitsRenderInput): FastModeState {
  const { fastModeDescriptor } = visibilityFor(input);
  return {
    supported: fastModeDescriptor !== null,
    enabled: fastModeDescriptor?.currentValue === true,
  };
}

const ULTRATHINK_LABEL = msg("Ultrathink");

export function getProviderTraitsPrimaryLabel(input: TraitsRenderInput): string | null {
  const { primarySelectDescriptor, ultrathinkPromptControlled } = visibilityFor(input);
  if (!primarySelectDescriptor) return null;
  if (ultrathinkPromptControlled) return mSource(ULTRATHINK_LABEL);
  return getProviderOptionCurrentLabel(primarySelectDescriptor) ?? null;
}
