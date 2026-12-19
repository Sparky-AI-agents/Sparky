import {
  buildTraitsTriggerDisplay,
  getDescriptorStringValue,
  getTraitSelectChange,
  replaceDescriptorCurrentValue,
  selectableProviderOptionChoices,
  isReasoningSelect,
} from "@sparky/client-runtime/model-traits";
import {
  type ModelSelection,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type ScopedThreadRef,
  type ServerProviderModel,
} from "@sparky/contracts";
import {
  buildProviderOptionSelectionsFromDescriptors,
  getProviderOptionCurrentLabel,
  getProviderOptionDescriptors,
  isClaudeUltrathinkPrompt,
  resolveSelectableModel,
} from "@sparky/shared/model";
import { type M, mSource, msg, T, useMessages, type Msg } from "gt-react";
import { memo, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { CheckIcon, GaugeIcon, ZapIcon } from "lucide-react";
import {
  Menu,
  MenuGroup,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator as MenuDivider,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { useComposerDraftStore, DraftId } from "../../composerDraftStore";
import { getProviderModelCapabilities, keepsUnavailableModelOptions } from "../../providerModels";
import type { MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack } from "../ui/slider";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerControl, ComposerControlIcon, type ComposerControlSize } from "./ComposerControl";
import { useComposerMenuState } from "./useComposerMenuState";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

type ProviderOptions = ReadonlyArray<ProviderOptionSelection>;

/**
 * All the picker reads from the prompt while rendering. Passing this instead of
 * the prompt keeps the picker from re-rendering on every keystroke.
 */
export type PromptUltrathink = "none" | "prefix" | "body";

export function readPromptUltrathink(prompt: string): PromptUltrathink {
  if (!isClaudeUltrathinkPrompt(prompt)) return "none";
  return isClaudeUltrathinkPrompt(prompt.replace(/^Ultrathink:\s*/i, "")) ? "body" : "prefix";
}

const SAVED_OPTION_LABELS: Readonly<Record<string, string | Msg>> = {
  agent: msg({ context: "model option name" })`Agent`,
  effort: msg({ context: "model option name" })`Effort`,
  reasoningEffort: msg("Reasoning effort"),
  variant: msg({ context: "model option name" })`Reasoning`,
};

function savedOptionLabel(id: string, resolve: MessageResolver): string {
  const saved = SAVED_OPTION_LABELS[id];
  return saved !== undefined
    ? resolve(saved)
    : id
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/^./, (character) => character.toUpperCase());
}

function buildUnavailableModelOptionDescriptors(
  selections: ProviderOptions | null | undefined,
  resolve: MessageResolver,
): ReadonlyArray<ProviderOptionDescriptor> {
  return (selections ?? []).map((selection) =>
    typeof selection.value === "boolean"
      ? {
          id: selection.id,
          label: savedOptionLabel(selection.id, resolve),
          type: "boolean" as const,
          currentValue: selection.value,
        }
      : {
          id: selection.id,
          label: savedOptionLabel(selection.id, resolve),
          type: "select" as const,
          options: [{ id: selection.value, label: selection.value }],
          currentValue: selection.value,
        },
  );
}

type TraitsPersistence =
  | {
      threadRef?: ScopedThreadRef;
      draftId?: DraftId;
      /** Runs after a change is written to the draft. */
      onDraftModelOptionsChange?: () => void;
      onModelOptionsChange?: never;
    }
  | {
      threadRef?: undefined;
      draftId?: undefined;
      onDraftModelOptionsChange?: never;
      onModelOptionsChange: (nextOptions: ProviderOptions | undefined) => void;
    };

function DefaultBadge() {
  return (
    <Badge variant="outline" size="sm" className="min-w-0">
      <T context="the default option in a list">Default</T>
    </Badge>
  );
}

function getSelectedTraits(
  provider: ProviderDriverKind,
  models: ReadonlyArray<ServerProviderModel>,
  model: string | null | undefined,
  promptUltrathink: PromptUltrathink,
  modelOptions: ProviderOptions | null | undefined,
  allowPromptInjectedEffort: boolean,
  includePlanAgent: boolean | undefined,
  resolve: MessageResolver = mSource,
) {
  const caps = getProviderModelCapabilities(models, model, provider, includePlanAgent);
  const modelIsUnavailable =
    keepsUnavailableModelOptions(provider, model) &&
    resolveSelectableModel(provider, model, models) === null;
  const descriptors = modelIsUnavailable
    ? buildUnavailableModelOptionDescriptors(
        includePlanAgent
          ? modelOptions
          : modelOptions?.filter((option) => option.id !== "agent" || option.value !== "plan"),
        resolve,
      )
    : getProviderOptionDescriptors({
        caps,
        selections: modelOptions,
      });
  const selectDescriptors = descriptors.filter(
    (descriptor): descriptor is Extract<ProviderOptionDescriptor, { type: "select" }> =>
      descriptor.type === "select",
  );
  const booleanDescriptors = descriptors.filter(
    (descriptor): descriptor is Extract<ProviderOptionDescriptor, { type: "boolean" }> =>
      descriptor.type === "boolean",
  );
  const primarySelectDescriptor = selectDescriptors[0] ?? null;
  const contextWindowDescriptor =
    selectDescriptors.find((descriptor) => descriptor.id === "contextWindow") ?? null;
  const agentDescriptor = selectDescriptors.find((descriptor) => descriptor.id === "agent") ?? null;
  const fastModeDescriptor =
    booleanDescriptors.find((descriptor) => descriptor.id === "fastMode") ?? null;
  const thinkingDescriptor =
    booleanDescriptors.find((descriptor) => descriptor.id === "thinking") ?? null;

  const ultrathinkPromptControlled =
    allowPromptInjectedEffort &&
    (primarySelectDescriptor?.promptInjectedValues?.length ?? 0) > 0 &&
    promptUltrathink !== "none";
  const ultrathinkInBodyText = ultrathinkPromptControlled && promptUltrathink === "body";
  const effort =
    (ultrathinkPromptControlled
      ? "ultrathink"
      : getDescriptorStringValue(primarySelectDescriptor)) ?? null;
  const thinkingEnabled =
    typeof thinkingDescriptor?.currentValue === "boolean" ? thinkingDescriptor.currentValue : null;
  const contextWindow = getDescriptorStringValue(contextWindowDescriptor);
  const selectedAgent = getDescriptorStringValue(agentDescriptor);
  const selectedAgentLabel = agentDescriptor
    ? getProviderOptionCurrentLabel(agentDescriptor)
    : null;

  return {
    caps,
    descriptors,
    selectDescriptors,
    booleanDescriptors,
    primarySelectDescriptor,
    contextWindowDescriptor,
    agentDescriptor,
    fastModeDescriptor,
    thinkingDescriptor,
    effort,
    thinkingEnabled,
    contextWindow,
    ultrathinkPromptControlled,
    ultrathinkInBodyText,
    selectedAgent,
    selectedAgentLabel,
    modelIsUnavailable,
  };
}

export function getTraitsSectionVisibility(input: {
  provider: ProviderDriverKind;
  models: ReadonlyArray<ServerProviderModel>;
  model: string | null | undefined;
  promptUltrathink?: PromptUltrathink | undefined;
  modelOptions?: ProviderOptions | null | undefined;
  allowPromptInjectedEffort?: boolean;
  includePlanAgent?: boolean | undefined;
  resolve?: MessageResolver;
}) {
  const selected = getSelectedTraits(
    input.provider,
    input.models,
    input.model,
    input.promptUltrathink ?? "none",
    input.modelOptions,
    input.allowPromptInjectedEffort ?? true,
    input.includePlanAgent,
    input.resolve,
  );

  const showEffort = selected.primarySelectDescriptor !== null;
  const showThinking = selected.thinkingDescriptor !== null;
  const showFastMode = selected.fastModeDescriptor !== null;
  const showContextWindow = selected.contextWindowDescriptor !== null;
  const showAgent = selected.agentDescriptor !== null;

  return {
    ...selected,
    showEffort,
    showThinking,
    showFastMode,
    showContextWindow,
    showAgent,
    hasAnyControls:
      showEffort ||
      showThinking ||
      showFastMode ||
      showContextWindow ||
      showAgent ||
      (selected.modelIsUnavailable && selected.descriptors.length > 0),
  };
}

/**
 * `modelOptions` must already carry the composer's implicit defaults (see
 * `withImplicitFastModeDefault`) so the persisted selection matches what the
 * picker would write.
 */
export function getReasoningTraitStep(
  input: {
    provider: ProviderDriverKind;
    instanceId: ProviderInstanceId;
    model: string;
    models: ReadonlyArray<ServerProviderModel>;
    modelOptions: ProviderOptions | undefined;
    reportedModelSelection: ModelSelection | null | undefined;
    prompt: string;
    includePlanAgent?: boolean | undefined;
    direction: 1 | -1;
  },
  m: M,
) {
  const selected = getSelectedTraits(
    input.provider,
    input.models,
    input.model,
    readPromptUltrathink(input.prompt),
    input.modelOptions,
    true,
    input.includePlanAgent,
    m,
  );
  if (selected.modelIsUnavailable || selected.ultrathinkInBodyText) return null;
  const descriptor = selected.selectDescriptors.find(isReasoningSelect);
  const choices = descriptor ? selectableProviderOptionChoices(descriptor) : [];
  if (!descriptor || choices.length < 2) return null;
  const isPrimary = descriptor.id === selected.primarySelectDescriptor?.id;
  const current =
    isPrimary && selected.ultrathinkPromptControlled
      ? "ultrathink"
      : getDescriptorStringValue(
          descriptor,
          { instanceId: input.instanceId, model: input.model, options: input.modelOptions ?? [] },
          input.reportedModelSelection,
        );
  // Walk the full catalog order so a typed Ultrathink keeps its place, then land on a pickable level.
  const ordered = input.direction > 0 ? descriptor.options : descriptor.options.toReversed();
  const position =
    [current, getDescriptorStringValue(descriptor)]
      .map((value) => ordered.findIndex((option) => option.id === value))
      .find((index) => index >= 0) ?? -1;
  const next = [...ordered.slice(position + 1), ...ordered.slice(0, Math.max(position, 0))].find(
    (option) => choices.includes(option),
  );
  const change = next && getTraitSelectChange(selected, descriptor, input.prompt, next.id);
  return change?.modelOptions ? { prompt: change.prompt, modelOptions: change.modelOptions } : null;
}

export interface TraitsMenuContentProps {
  provider: ProviderDriverKind;
  instanceId?: ProviderInstanceId;
  models: ReadonlyArray<ServerProviderModel>;
  model: string | null | undefined;
  promptUltrathink?: PromptUltrathink | undefined;
  /** Receives an edit of the live prompt; the picker never holds the prompt text itself. */
  onPromptEdit?: (edit: (prompt: string) => string) => void;
  modelOptions?: ProviderOptions | null | undefined;
  reportedModelSelection?: ModelSelection | null | undefined;
  allowPromptInjectedEffort?: boolean;
  includePlanAgent?: boolean | undefined;
  /** Each trait opens as its own submenu, for embedding in another menu. */
  nested?: boolean;
  triggerClassName?: string;
}

export type TraitsSelectionInput = TraitsMenuContentProps & TraitsPersistence;

/** The model's traits with their shown values, and writers that persist a change. */
export function useTraitsSelection({
  provider,
  instanceId,
  models,
  model,
  promptUltrathink,
  onPromptEdit,
  modelOptions,
  reportedModelSelection,
  allowPromptInjectedEffort = true,
  includePlanAgent,
  nested: _nested,
  triggerClassName: _triggerClassName,
  ...persistence
}: TraitsSelectionInput) {
  const modelSelection =
    instanceId && model ? { instanceId, model, options: modelOptions ?? [] } : null;
  const setProviderModelOptions = useComposerDraftStore((store) => store.setProviderModelOptions);
  const resolve = useMessages();
  const updateModelOptions = (nextOptions: ProviderOptions | undefined) => {
    if ("onModelOptionsChange" in persistence) {
      persistence.onModelOptionsChange(nextOptions);
      return;
    }
    const threadTarget = persistence.threadRef ?? persistence.draftId;
    if (!threadTarget) {
      return;
    }
    setProviderModelOptions(threadTarget, provider, nextOptions, {
      ...(instanceId ? { instanceId } : {}),
      model,
      persistSticky: true,
    });
    persistence.onDraftModelOptionsChange?.();
  };
  const selected = getTraitsSectionVisibility({
    provider,
    models,
    model,
    promptUltrathink,
    modelOptions,
    allowPromptInjectedEffort,
    includePlanAgent,
    resolve,
  });
  return {
    ...selected,
    /** The option a select shows, where an Ultrathink prompt owns the primary select. */
    selectValue: (descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>) =>
      selected.ultrathinkPromptControlled && descriptor.id === selected.primarySelectDescriptor?.id
        ? "ultrathink"
        : (getDescriptorStringValue(descriptor, modelSelection, reportedModelSelection) ?? ""),
    currentLabel: (descriptor: ProviderOptionDescriptor) =>
      getProviderOptionCurrentLabel(descriptor, modelSelection, reportedModelSelection),
    changeSelect: (
      descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>,
      value: string,
    ) => {
      // Whether a pick applies, and the options it writes, do not depend on the prompt text.
      const change = getTraitSelectChange(selected, descriptor, "", value);
      if (!change) return;
      onPromptEdit?.(
        (prompt) => getTraitSelectChange(selected, descriptor, prompt, value)?.prompt ?? prompt,
      );
      updateModelOptions(change.modelOptions);
    },
    changeBoolean: (descriptorId: string, value: boolean) => {
      updateModelOptions(
        buildProviderOptionSelectionsFromDescriptors(
          replaceDescriptorCurrentValue(selected.descriptors, descriptorId, value),
        ),
      );
    },
  };
}

const ULTRATHINK_IN_BODY_NOTE = msg(
  'Your prompt contains "ultrathink" in the text. Remove it to change this option.',
);

type TraitsPickerProps = TraitsSelectionInput & { closeOnClick?: boolean };

/** Upstream shows the context window as tokens, e.g. 200000 becomes 200K. */
function formatContextWindowOptionLabel(label: string): string {
  const tokenCount = Number(label.replaceAll(",", ""));
  if (!/^\d[\d,]*(?:\.\d+)?$/u.test(label) || !Number.isFinite(tokenCount)) {
    return label;
  }
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(tokenCount / 1_000)}K`;
}

export const TraitsMenuContent = memo(function TraitsMenuContentImpl({
  closeOnClick = true,
  ...props
}: TraitsPickerProps) {
  const traits = useTraitsSelection(props);
  const resolve = useMessages();
  const {
    descriptors,
    selectDescriptors,
    booleanDescriptors,
    primarySelectDescriptor,
    ultrathinkInBodyText,
    hasAnyControls,
    modelIsUnavailable,
  } = traits;
  const nested = props.nested === true;

  if (!hasAnyControls) {
    return null;
  }

  if (modelIsUnavailable) {
    return (
      <>
        {descriptors.map((descriptor, index) => {
          const value = traits.currentLabel(descriptor);
          if (!value) return null;
          return (
            <div key={descriptor.id}>
              {index > 0 ? <MenuDivider /> : null}
              <MenuGroup>
                <div className="px-2 pt-1.5 pb-1 font-medium text-muted-foreground text-xs">
                  {descriptor.label}
                </div>
                <div className="px-2 pb-1.5 text-muted-foreground/80 text-xs">{value}</div>
              </MenuGroup>
            </div>
          );
        })}
      </>
    );
  }

  return (
    <>
      {selectDescriptors.map((descriptor, index) => {
        const selectedValue = traits.selectValue(descriptor);
        const selectedOptionLabel =
          selectedValue === "ultrathink"
            ? "Ultrathink"
            : (descriptor.options.find((option) => option.id === selectedValue)?.label ??
              selectedValue);
        const ultrathinkNote =
          ultrathinkInBodyText && descriptor.id === primarySelectDescriptor?.id ? (
            <div className="px-2 pb-1.5 text-muted-foreground/80 text-xs">
              {resolve(ULTRATHINK_IN_BODY_NOTE)}
            </div>
          ) : null;

        if (nested) {
          return (
            <MenuSub key={descriptor.id}>
              <MenuSubTrigger className="grid grid-cols-[auto_minmax(0,1fr)_auto]">
                <span>{descriptor.label}</span>
                <span className="truncate text-right text-muted-foreground">
                  {selectedOptionLabel}
                </span>
              </MenuSubTrigger>
              <MenuSubPopup className="w-64">
                {ultrathinkNote}
                <MenuRadioGroup
                  value={selectedValue}
                  onValueChange={(value) => traits.changeSelect(descriptor, value)}
                >
                  {selectableProviderOptionChoices(descriptor).map((option) => (
                    <MenuRadioItem
                      key={option.id}
                      value={option.id}
                      hideIndicator
                      closeOnClick={closeOnClick}
                      disabled={
                        ultrathinkInBodyText && descriptor.id === primarySelectDescriptor?.id
                      }
                    >
                      <span className="flex w-full min-w-0 items-center justify-between gap-3">
                        <span className="min-w-0 truncate">
                          {descriptor.id === "contextWindow"
                            ? formatContextWindowOptionLabel(option.label)
                            : option.label}
                          {option.isDefault ? (
                            <>
                              {" "}
                              <DefaultBadge />
                            </>
                          ) : null}
                        </span>
                        {option.id === selectedValue ? (
                          <CheckIcon className="size-3.5 shrink-0 text-foreground" />
                        ) : null}
                      </span>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuSubPopup>
            </MenuSub>
          );
        }

        return (
          <div key={descriptor.id}>
            {index > 0 ? <MenuDivider /> : null}
            <MenuGroup>
              <div className="px-2 pt-1.5 pb-1 font-medium text-muted-foreground text-xs">
                {descriptor.label}
              </div>
              {ultrathinkNote}
              <MenuRadioGroup
                value={selectedValue}
                onValueChange={(value) => traits.changeSelect(descriptor, value)}
              >
                {selectableProviderOptionChoices(descriptor).map((option) => (
                  <MenuRadioItem
                    key={option.id}
                    value={option.id}
                    hideIndicator
                    closeOnClick={closeOnClick}
                    disabled={ultrathinkInBodyText && descriptor.id === primarySelectDescriptor?.id}
                  >
                    <span className="flex w-full min-w-0 flex-col">
                      <span className="flex min-w-0 items-center gap-1">
                        <span className="min-w-0 truncate">{option.label}</span>
                        {option.isDefault ? <DefaultBadge /> : null}
                      </span>
                      {option.description ? (
                        <span className="max-w-56 text-pretty text-muted-foreground/80 text-xs">
                          {option.description}
                        </span>
                      ) : null}
                    </span>
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuGroup>
          </div>
        );
      })}
      {booleanDescriptors.map((descriptor, index) => {
        const selectedValue = descriptor.currentValue === true ? "on" : "off";

        if (nested) {
          return (
            <MenuSub key={descriptor.id}>
              <MenuSubTrigger className="grid grid-cols-[auto_minmax(0,1fr)_auto]">
                <span>{descriptor.label}</span>
                <span className="truncate text-right text-muted-foreground">
                  {selectedValue === "on" ? (
                    <T context="toggle state">On</T>
                  ) : (
                    <T context="toggle state">Off</T>
                  )}
                </span>
              </MenuSubTrigger>
              <MenuSubPopup className="w-48">
                <MenuRadioGroup
                  value={selectedValue}
                  onValueChange={(value) => traits.changeBoolean(descriptor.id, value === "on")}
                >
                  {(["on", "off"] as const).map((value) => (
                    <MenuRadioItem
                      key={value}
                      value={value}
                      hideIndicator
                      closeOnClick={closeOnClick}
                    >
                      <span className="flex w-full min-w-0 items-center justify-between gap-3">
                        <span>
                          {value === "on" ? (
                            <T context="toggle state">On</T>
                          ) : (
                            <T context="toggle state">Off</T>
                          )}
                        </span>
                        {value === selectedValue ? (
                          <CheckIcon className="size-3.5 shrink-0 text-foreground" />
                        ) : null}
                      </span>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuSubPopup>
            </MenuSub>
          );
        }

        return (
          <div key={descriptor.id}>
            {index > 0 || selectDescriptors.length > 0 ? <MenuDivider /> : null}
            <MenuGroup>
              <div className="px-2 py-1.5 font-medium text-muted-foreground text-xs">
                {descriptor.label}
              </div>
              <MenuRadioGroup
                value={selectedValue}
                onValueChange={(value) => traits.changeBoolean(descriptor.id, value === "on")}
              >
                {(["on", "off"] as const).map((value) => (
                  <MenuRadioItem
                    key={value}
                    value={value}
                    hideIndicator
                    closeOnClick={closeOnClick}
                  >
                    <span className="flex w-full min-w-0 items-center justify-between gap-3">
                      <span>
                        {value === "on" ? (
                          <T context="toggle state">On</T>
                        ) : (
                          <T context="toggle state">Off</T>
                        )}
                      </span>
                    </span>
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuGroup>
          </div>
        );
      })}
    </>
  );
});

/** The fast-mode toggle that sits beside the composer's controls. */
export const TraitsFastModeControl = memo(function TraitsFastModeControl(
  props: TraitsSelectionInput & { placement?: "trigger" | "popup" },
) {
  const traits = useTraitsSelection(props);
  const { fastModeDescriptor } = traits;
  const fastModeEnabled = fastModeDescriptor?.currentValue === true;
  const supported = fastModeDescriptor !== null;
  const tooltip = supported
    ? fastModeEnabled
      ? "Turn Fast priority off"
      : "Turn Fast priority on"
    : "This provider doesn't support fast mode";
  const isTriggerPlacement = props.placement === "trigger";

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className="inline-flex shrink-0 rounded-full"
            tabIndex={supported ? undefined : 0}
            data-fast-mode-supported={supported ? "true" : "false"}
          />
        }
      >
        <Button
          type="button"
          size={isTriggerPlacement ? "icon-sm" : "icon-xs"}
          variant="ghost"
          aria-label={tooltip}
          aria-pressed={supported ? fastModeEnabled : undefined}
          disabled={!supported}
          data-fast-mode-enabled={fastModeEnabled ? "true" : "false"}
          onClick={() => {
            if (fastModeDescriptor) traits.changeBoolean(fastModeDescriptor.id, !fastModeEnabled);
          }}
        >
          <ZapIcon
            className={cn(
              "size-4 transition-colors duration-200 ease-out motion-reduce:transition-none",
              fastModeEnabled
                ? "fill-current text-foreground"
                : supported
                  ? "fill-transparent text-muted-foreground"
                  : "fill-transparent text-muted-foreground/35 grayscale",
            )}
            aria-hidden
          />
        </Button>
      </TooltipTrigger>
      <TooltipPopup side="top">{tooltip}</TooltipPopup>
    </Tooltip>
  );
});

const SLIDER_SNAP_DURATION_MS = 240;

type SliderSnapAnimation = {
  indicatorWidthPercent: number;
  keyIndex: number;
  thumbOffsetPx: number;
};

/** Upstream's slider for the primary trait, e.g. effort, as a row of ticks. */
export const TraitsSliderContent = memo(function TraitsSliderContent(props: TraitsSelectionInput) {
  const traits = useTraitsSelection(props);
  const { primarySelectDescriptor, ultrathinkInBodyText } = traits;
  const options = primarySelectDescriptor?.options ?? [];
  const selectedValue = primarySelectDescriptor ? traits.selectValue(primarySelectDescriptor) : "";
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.id === selectedValue),
  );
  const [sliderRevision, setSliderRevision] = useState(0);
  const [sliderSnap, setSliderSnap] = useState<SliderSnapAnimation | null>(null);
  const sliderContentRef = useRef<HTMLDivElement>(null);
  const snapTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- unmount cleanup: a pending snap timer must not fire into an unmounted slider
  useEffect(() => {
    return () => {
      if (snapTimeoutRef.current !== null) {
        clearTimeout(snapTimeoutRef.current);
      }
    };
  }, []);

  if (!primarySelectDescriptor || options.length === 0) {
    return null;
  }

  const optionCount = options.length;
  const maxIndex = Math.max(0, optionCount - 1);
  const previewIndex = Math.max(0, Math.min(maxIndex, selectedIndex));
  const previewLabel = options[previewIndex]?.label ?? selectedValue;

  const getSliderSnapAnimation = (nextIndex: number): SliderSnapAnimation | null => {
    const sliderContent = sliderContentRef.current;
    const control = sliderContent?.querySelector<HTMLElement>('[data-slot="slider-control"]');
    const thumb = sliderContent?.querySelector<HTMLElement>('[data-slot="slider-thumb"]');
    const targetTick = sliderContent?.querySelector<HTMLElement>(
      `[data-slider-option-index="${nextIndex}"]`,
    );
    if (!control || !thumb || !targetTick) return null;

    const controlRect = control.getBoundingClientRect();
    const thumbRect = thumb.getBoundingClientRect();
    const targetTickRect = targetTick.getBoundingClientRect();
    if (controlRect.width === 0) return null;

    const currentThumbCenter = thumbRect.left + thumbRect.width / 2;
    const targetCenter = targetTickRect.left + targetTickRect.width / 2;
    const indicatorWidthPercent = Math.max(
      0,
      Math.min(100, ((targetCenter - controlRect.left) / controlRect.width) * 100),
    );

    return {
      indicatorWidthPercent,
      keyIndex: selectedIndex,
      thumbOffsetPx: targetCenter - currentThumbCenter,
    };
  };

  const applyOption = (optionId: string) => {
    if (ultrathinkInBodyText || optionId === selectedValue) return;
    traits.changeSelect(primarySelectDescriptor, optionId);
  };

  const commitValue = (value: number | readonly number[], reason?: string) => {
    const nextValue = typeof value === "number" ? value : (value[0] ?? 0);
    const nextIndex = Math.max(0, Math.min(maxIndex, Math.round(nextValue)));
    const option = options[nextIndex];
    const shouldAnimateSnap =
      Boolean(option) &&
      (reason === "drag" || reason === "track-press") &&
      Math.abs(nextValue - nextIndex) > 0.001;
    const snapAnimation = shouldAnimateSnap ? getSliderSnapAnimation(nextIndex) : null;

    if (snapTimeoutRef.current !== null) {
      clearTimeout(snapTimeoutRef.current);
      snapTimeoutRef.current = null;
    }
    if (snapAnimation) {
      setSliderSnap(snapAnimation);
      snapTimeoutRef.current = setTimeout(() => {
        setSliderSnap(null);
        setSliderRevision((revision) => revision + 1);
        snapTimeoutRef.current = null;
        if (option) applyOption(option.id);
      }, SLIDER_SNAP_DURATION_MS);
      return;
    }

    setSliderSnap(null);
    setSliderRevision((revision) => revision + 1);
    if (option) applyOption(option.id);
  };

  const handleSliderKeyDown = (event: KeyboardEvent) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      nextIndex = previewIndex - 1;
    } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      nextIndex = previewIndex + 1;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = maxIndex;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    commitValue(Math.max(0, Math.min(maxIndex, nextIndex)));
  };

  return (
    <div ref={sliderContentRef} className="px-4 pb-1" data-traits-slider-content="true">
      <Slider
        key={`${primarySelectDescriptor.id}:${sliderSnap?.keyIndex ?? selectedIndex}:${sliderRevision}`}
        aria-label={primarySelectDescriptor.label}
        data-slider-snapping={sliderSnap ? "" : undefined}
        disabled={ultrathinkInBodyText}
        min={0}
        max={maxIndex}
        step={0.01}
        largeStep={1}
        thumbAlignment="edge"
        defaultValue={selectedIndex}
        onValueCommitted={(value, details) => commitValue(value, details.reason)}
      >
        <SliderControl>
          <SliderTrack>
            <SliderIndicator
              style={sliderSnap ? { width: `${sliderSnap.indicatorWidthPercent}%` } : undefined}
            />
          </SliderTrack>
          <div className="pointer-events-none absolute inset-x-4 inset-y-0" aria-hidden>
            {options.map((option, index) => (
              <span
                key={option.id}
                className={cn(
                  "absolute top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[background-color,box-shadow,scale,opacity] duration-200 ease-out motion-reduce:transition-none",
                  index === previewIndex
                    ? "scale-150 bg-white shadow-md shadow-white/45"
                    : index < selectedIndex
                      ? "bg-white/70"
                      : "bg-foreground/20",
                )}
                data-slider-option-index={index}
                style={{ left: `${optionCount === 1 ? 50 : (index / (optionCount - 1)) * 100}%` }}
              />
            ))}
          </div>
          <SliderThumb
            aria-label={`${primarySelectDescriptor.label}: ${previewLabel}`}
            onKeyDown={handleSliderKeyDown}
            style={
              sliderSnap ? { transform: `translateX(${sliderSnap.thumbOffsetPx}px)` } : undefined
            }
          />
        </SliderControl>
      </Slider>
      <div
        key={previewLabel}
        className="sr-only transition-opacity duration-150"
        aria-live="polite"
        data-slider-preview-label={previewLabel}
      >
        {previewLabel}
      </div>
    </div>
  );
});

type TraitsPickerTriggerProps = TraitsPickerProps & {
  size?: ComposerControlSize;
  hidden?: boolean;
  disabled?: boolean;
};

export const TraitsPicker = memo(function TraitsPicker({
  size = "sm",
  hidden = false,
  disabled = false,
  ...props
}: TraitsPickerTriggerProps) {
  const [isMenuOpen, setIsMenuOpen] = useComposerMenuState(hidden || disabled);
  const traits = useTraitsSelection(props);
  const resolve = useMessages();
  if (!traits.hasAnyControls) {
    return null;
  }
  const { label: triggerLabel } = buildTraitsTriggerDisplay(
    {
      descriptors: traits.descriptors,
      primarySelectDescriptorId: traits.primarySelectDescriptor?.id ?? null,
      ultrathinkPromptControlled: traits.ultrathinkPromptControlled,
      modelSelection:
        props.instanceId && props.model
          ? { instanceId: props.instanceId, model: props.model, options: props.modelOptions ?? [] }
          : null,
      reportedModelSelection: props.reportedModelSelection,
    },
    resolve,
  );
  const isCodexStyle = props.provider === "codex";

  return (
    <Menu
      open={isMenuOpen}
      onOpenChange={(open) => {
        setIsMenuOpen(open && !disabled);
      }}
    >
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={
              <ComposerControl
                disabled={disabled}
                aria-label={triggerLabel}
                size={size}
                className={cn(
                  isCodexStyle
                    ? "min-w-0 max-w-40 shrink justify-start overflow-hidden whitespace-nowrap sm:max-w-48"
                    : "shrink-0 whitespace-nowrap",
                  props.triggerClassName,
                )}
              />
            }
          />
        }
        label={triggerLabel}
      >
        {isCodexStyle ? (
          <span
            className={cn("flex min-w-0 w-full items-center", size === "xs" ? "gap-1" : "gap-1.5")}
          >
            <ComposerControlIcon icon={GaugeIcon} size={size} />
            <span data-composer-control-label className="min-w-0 truncate">
              {triggerLabel}
            </span>
          </span>
        ) : (
          <>
            <ComposerControlIcon icon={GaugeIcon} size={size} />
            <span data-composer-control-label>{triggerLabel}</span>
          </>
        )}
      </SharedTooltipTrigger>
      <MenuPopup align="start">
        <TraitsMenuContent {...props} />
      </MenuPopup>
    </Menu>
  );
});
