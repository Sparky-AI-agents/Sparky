import {
  ANTIGRAVITY_DEFAULT_MODEL,
  type EnvironmentId,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ResolvedKeybindingsConfig,
} from "@sparky/contracts";
import type { ModelSelectorStyle } from "@sparky/contracts/settings";
import { RegistryContext } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import {
  memo,
  type FocusEvent,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, ZapIcon } from "lucide-react";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { ChatGptSharingControl } from "./ChatGptSharingControl";
import { ComposerControl } from "./ComposerControl";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import {
  ModelEsque,
  getDisplayModelName,
  getModelProviderPresentation,
  getTriggerDisplayModelName,
} from "./providerIconUtils";
import type { ProviderInstanceEntry } from "../../providerInstances";
import {
  buildCompactModelProviderGroups,
  findCompactModelProviderGroup,
} from "./compactModelPicker";
import { usePrimarySettings } from "../../hooks/useSettings";
import { resolveModelPickerSelectedModel, shouldOfferModelPickerSetup } from "./ModelPickerContent";
import { ModelStatsCard, type ModelStatsTarget } from "./ModelStatsCard";
import { retainedModelWhileProviderLocked } from "./ProviderModelPicker.logic";
import { useComposerMenuProps } from "./composerEventScope";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { shortcutLabelForCommand } from "../../keybindings";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  getProviderFastModeState,
  getProviderTraitsPrimaryLabel,
  renderProviderFastModeControl,
  renderProviderTraitsMenuContent,
  renderProviderTraitsSliderContent,
  type TraitsRenderInput,
} from "./composerProviderState";

/**
 * Holds the page still behind the open picker. It locks the window that owns the trigger, so a
 * pop-out's picker does not scroll the main window, and lets wheel and touch scroll the picker.
 */
function lockBackgroundScroll(trigger: Element | null) {
  if (!trigger) return;
  const ownerDocument = trigger.ownerDocument;
  const ownerWindow = ownerDocument.defaultView ?? window;
  const { documentElement, body } = ownerDocument;
  const previousDocumentOverscrollBehavior = documentElement.style.overscrollBehavior;
  const previousBodyOverflow = body.style.overflow;
  const previousBodyPaddingRight = body.style.paddingRight;
  const scrollbarWidth = ownerWindow.innerWidth - documentElement.clientWidth;

  documentElement.style.overscrollBehavior = "contain";
  body.style.overflow = "hidden";
  if (scrollbarWidth > 0) {
    body.style.paddingRight = `${scrollbarWidth}px`;
  }

  const shouldAllowOverlayScroll = (target: EventTarget | null) =>
    isElementOfAnyWindow(target) &&
    target.closest("[data-model-picker-content], [data-slider-model-picker-content]");
  const preventBackgroundWheel = (event: WheelEvent) => {
    if (!shouldAllowOverlayScroll(event.target)) event.preventDefault();
  };
  const preventBackgroundTouchMove = (event: TouchEvent) => {
    if (!shouldAllowOverlayScroll(event.target)) event.preventDefault();
  };

  ownerDocument.addEventListener("wheel", preventBackgroundWheel, {
    capture: true,
    passive: false,
  });
  ownerDocument.addEventListener("touchmove", preventBackgroundTouchMove, {
    capture: true,
    passive: false,
  });

  return () => {
    ownerDocument.removeEventListener("wheel", preventBackgroundWheel, { capture: true });
    ownerDocument.removeEventListener("touchmove", preventBackgroundTouchMove, { capture: true });
    documentElement.style.overscrollBehavior = previousDocumentOverscrollBehavior;
    body.style.overflow = previousBodyOverflow;
    body.style.paddingRight = previousBodyPaddingRight;
  };
}

function UnsupportedFastModeControl({ placement }: { placement: "trigger" | "popup" }) {
  const gt = useGT();
  const label = gt`This provider doesn't support fast mode`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className="inline-flex shrink-0 rounded-full"
            tabIndex={0}
            data-fast-mode-supported="false"
          />
        }
      >
        <Button
          type="button"
          size={placement === "trigger" ? "icon-sm" : "icon-xs"}
          variant="ghost"
          aria-label={label}
          disabled
        >
          <ZapIcon
            className="size-4 fill-transparent text-muted-foreground/35 grayscale"
            aria-hidden
          />
        </Button>
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}

function ModelMenuItems({
  environmentId,
  instance,
  models,
  isMultiSelect,
  isChecked,
  disabledReason,
  onPick,
}: {
  environmentId: EnvironmentId | null;
  instance: ProviderInstanceEntry;
  models: ReadonlyArray<ModelEsque>;
  isMultiSelect: boolean;
  isChecked: (model: string) => boolean;
  disabledReason: (model: string) => string | null;
  onPick: (model: string) => void;
}) {
  const [statsTarget, setStatsTarget] = useState<ModelStatsTarget | null>(null);
  // A tap picks the model, so a touch screen has no hover to open the card with.
  const isCoarsePointer = useMediaQuery({ pointer: "coarse" });
  // The menu focuses the row under the pointer, so focus covers both hover and arrow keys.
  const statsRowProps = (slug: string) => ({
    onFocus: (event: FocusEvent<HTMLElement>) => setStatsTarget({ slug, row: event.currentTarget }),
    onBlur: () => setStatsTarget((current) => (current?.slug === slug ? null : current)),
  });
  const statsCard = isCoarsePointer ? null : (
    <ModelStatsCard
      environmentId={environmentId}
      instance={instance}
      models={models}
      target={statsTarget}
    />
  );
  const rowLabel = (model: ModelEsque, checked = false) => {
    const Icon = getModelProviderPresentation(model)?.Icon;
    return (
      <span className="flex min-w-0 items-center gap-2">
        {Icon ? <Icon className="size-4 shrink-0" aria-hidden /> : null}
        <span className="min-w-0 flex-1 truncate">{getDisplayModelName(model)}</span>
        {checked ? <CheckIcon className="size-3.5 shrink-0" aria-hidden /> : null}
      </span>
    );
  };

  if (isMultiSelect) {
    return (
      <>
        {models.map((model) => (
          <MenuCheckboxItem
            key={model.slug}
            checked={isChecked(model.slug)}
            closeOnClick={false}
            disabled={Boolean(disabledReason(model.slug))}
            title={disabledReason(model.slug) ?? undefined}
            onCheckedChange={() => onPick(model.slug)}
            {...statsRowProps(model.slug)}
          >
            {rowLabel(model)}
          </MenuCheckboxItem>
        ))}
        {statsCard}
      </>
    );
  }

  const checkedSlug = models.find((model) => isChecked(model.slug))?.slug ?? "";
  return (
    <MenuRadioGroup value={checkedSlug} onValueChange={onPick}>
      {models.map((model) => (
        <MenuRadioItem
          key={model.slug}
          value={model.slug}
          hideIndicator
          disabled={Boolean(disabledReason(model.slug))}
          title={disabledReason(model.slug) ?? undefined}
          {...statsRowProps(model.slug)}
        >
          {rowLabel(model, model.slug === checkedSlug)}
        </MenuRadioItem>
      ))}
      {statsCard}
    </MenuRadioGroup>
  );
}

export type ProviderModelPickerProps = {
  /** Null or omitted when no environment is connected, which skips the catalog refresh on open. */
  environmentId?: EnvironmentId | null;
  /** The instance currently selected in the composer. Drives the trigger icon, label and selected rows. */
  activeInstanceId: ProviderInstanceId;
  model: string;
  /** With `onToggleModel`, the picker is multi-select: these are the checked models. */
  selectedModels?: ReadonlyArray<{ instanceId: ProviderInstanceId; model: string }>;
  onToggleModel?: (instanceId: ProviderInstanceId, model: string) => void;
  lockedProvider: ProviderDriverKind | null;
  lockedContinuationGroupKey?: string | null;
  /** Configured instances used to build provider and model menu groups. */
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  keybindings?: ResolvedKeybindingsConfig;
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  activeProviderIconClassName?: string;
  /** Overrides the saved setting, for the settings panels that always use one style. */
  selectorStyle?: ModelSelectorStyle;
  /** The composer's traits for the active model, shown as submenus of the model menu. */
  traits?: TraitsRenderInput | null;
  /** Shown after the model name inside the same trigger, such as the effort level. */
  triggerSuffix?: ReactNode;
  /** Names the suffix for the tooltip and screen readers. */
  triggerDetail?: string | null;
  /** Composer shortcuts this trigger answers besides the picker's own. */
  triggerShortcuts?: string;
  triggerLabel?: string;
  triggerAriaLabel?: string;
  /** Rendered at the bottom of the popup, below the traits, e.g. the permissions picker. */
  footer?: ReactNode;
  compact?: boolean;
  disabled?: boolean;
  open?: boolean;
  triggerClassName?: string;
  isComposerOwned?: boolean;
  popupAlign?: "start" | "end";
  onOpenChange?: (open: boolean) => void;
  /** Shows a + at the end of the provider list; the picker closes before this runs. */
  onAddProvider?: () => void;
  /** Offers provider setup for the active instance when it has no usable models yet. */
  onOpenProviderSetup?: (instanceId: ProviderInstanceId) => void;
  getModelDisabledReason?: (instanceId: ProviderInstanceId, model: string) => string | null;
  onInstanceModelChange: (instanceId: ProviderInstanceId, model: string) => void;
};

export const ProviderModelPicker = memo(function ProviderModelPicker(
  props: ProviderModelPickerProps,
) {
  const settings = usePrimarySettings();
  const gt = useGT();
  const composerFloatingLayerProps = useComposerMenuProps();
  const registry = useContext(RegistryContext);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [uncontrolledIsMenuOpen, setUncontrolledIsMenuOpen] = useState(false);
  const [isAdvancedMenuOpen, setIsAdvancedMenuOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const isMenuOpen = props.open ?? uncontrolledIsMenuOpen;
  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- locks the owning window's document scroll while the picker is open, which is an external system
  useEffect(() => {
    if (!isMenuOpen) return;
    return lockBackgroundScroll(triggerRef.current);
  }, [isMenuOpen]);
  const refreshModelCatalog = useEffectEvent(() => {
    const environmentId = props.environmentId;
    if (!environmentId) return;
    // An older server drops the field and probes every provider.
    const config = registry.get(serverEnvironment.configValueAtom(environmentId));
    if (config?.environment.capabilities.modelCatalogRefresh !== true) return;
    void refreshProviders({ environmentId, input: { modelCatalogOnly: true } });
  });
  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- asks the server for newly released models on every open; a parent, a keybinding or the palette can open the picker, so no one handler sees them all
  useEffect(() => {
    if (isMenuOpen) refreshModelCatalog();
  }, [isMenuOpen]);

  const activeEntry =
    props.instanceEntries.find((entry) => entry.instanceId === props.activeInstanceId) ?? null;
  const selectedInstanceOptions = props.modelOptionsByInstance.get(props.activeInstanceId) ?? [];
  const selectedModel =
    resolveModelPickerSelectedModel({
      driverKind: activeEntry?.driverKind,
      model: props.model,
      options: selectedInstanceOptions,
    }) ??
    retainedModelWhileProviderLocked(activeEntry, props.model) ??
    (activeEntry?.driverKind === "opencode" || activeEntry?.driverKind === "antigravity"
      ? undefined
      : selectedInstanceOptions[0]);
  const withUnavailable = (model: string, isUnavailable: boolean | undefined) =>
    isUnavailable ? gt`${{ model }} (Unavailable)` : model;
  const modelFallback =
    props.model === ANTIGRAVITY_DEFAULT_MODEL ? gt`Choose model` : props.model || gt`Choose model`;
  const selectedTriggerName = selectedModel
    ? withUnavailable(
        getTriggerDisplayModelName(selectedModel, activeEntry?.driverKind),
        selectedModel.isUnavailable,
      )
    : modelFallback;
  const selectedFullName = selectedModel
    ? withUnavailable(getDisplayModelName(selectedModel), selectedModel.isUnavailable)
    : modelFallback;

  const selectedEntries = props.selectedModels?.map((selection) => {
    const entry = props.instanceEntries.find(
      (candidate) => candidate.instanceId === selection.instanceId,
    );
    const model = resolveModelPickerSelectedModel({
      driverKind: entry?.driverKind,
      model: selection.model,
      options: props.modelOptionsByInstance.get(selection.instanceId) ?? [],
    });
    return {
      ...selection,
      label: model
        ? withUnavailable(getTriggerDisplayModelName(model, entry?.driverKind), model.isUnavailable)
        : selection.model,
      fullLabel: model
        ? withUnavailable(getDisplayModelName(model), model.isUnavailable)
        : selection.model,
    };
  });
  const multipleLabel = selectedEntries
    ? selectedEntries.length === 0
      ? gt`Choose models`
      : selectedEntries.map((selection) => selection.label).join(", ")
    : undefined;
  const allModelNames = selectedEntries
    ? selectedEntries.map((selection) => selection.fullLabel).join(", ") || gt`Choose models`
    : undefined;
  const shortcutLabel = props.keybindings
    ? shortcutLabelForCommand(props.keybindings, "modelPicker.toggle")
    : null;
  const triggerText = props.triggerLabel ?? multipleLabel ?? selectedTriggerName;
  const triggerTooltipContent = [
    props.triggerLabel ?? allModelNames ?? selectedFullName,
    props.triggerDetail,
    shortcutLabel,
  ]
    .filter(Boolean)
    .join(" · ");

  const traits = props.traits ?? null;
  const primaryTraitLabel = traits ? getProviderTraitsPrimaryLabel(traits) : null;
  const fastModeState = traits ? getProviderFastModeState(traits) : null;
  const fastModeTriggerControl = traits ? renderProviderFastModeControl(traits, "trigger") : null;
  const fastModePopupControl = traits ? renderProviderFastModeControl(traits, "popup") : null;
  const traitsMenuContent = traits
    ? renderProviderTraitsMenuContent({ ...traits, nested: true })
    : null;
  const traitsSliderContent = traits ? renderProviderTraitsSliderContent(traits) : null;

  const setIsMenuOpen = (open: boolean) => {
    props.onOpenChange?.(open);
    if (!open) setIsAdvancedMenuOpen(false);
    if (props.open === undefined) {
      setUncontrolledIsMenuOpen(open);
    }
  };

  const isMultiSelect = props.onToggleModel !== undefined;
  const isModelChecked = (instanceId: ProviderInstanceId, model: string) =>
    props.selectedModels
      ? props.selectedModels.some(
          (selection) => selection.instanceId === instanceId && selection.model === model,
        )
      : instanceId === props.activeInstanceId && model === props.model;

  const handleInstanceModelChange = (instanceId: ProviderInstanceId, model: string) => {
    if (props.disabled) return;
    if (isMultiSelect) {
      // Multi-select keeps the menu open so several models can be checked in a row.
      props.onToggleModel?.(instanceId, model);
      return;
    }
    props.onInstanceModelChange(instanceId, model);
    setIsMenuOpen(false);
  };

  const providerGroups = buildCompactModelProviderGroups({
    instanceEntries: props.instanceEntries,
    modelOptionsByInstance: props.modelOptionsByInstance,
    lockedProvider: props.lockedProvider,
    lockedContinuationGroupKey: props.lockedContinuationGroupKey ?? null,
  });
  const selectedProviderGroup =
    findCompactModelProviderGroup(providerGroups, props.activeInstanceId, props.model) ??
    providerGroups[0] ??
    null;

  const selectProviderGroup = (groupId: string) => {
    const group = providerGroups.find((candidate) => candidate.id === groupId);
    const model = group?.models.find(
      (candidate) => !props.getModelDisabledReason?.(group.instanceId, candidate.slug),
    );
    if (group && model) {
      props.onInstanceModelChange(group.instanceId, model.slug);
      setIsMenuOpen(false);
    }
  };

  const ActiveModelProviderIcon = selectedModel
    ? (getModelProviderPresentation(selectedModel)?.Icon ?? null)
    : null;
  const isSliderStyle = (props.selectorStyle ?? settings.modelSelectorStyle) === "slider";
  const triggerAriaLabel = [
    props.triggerAriaLabel ?? props.triggerLabel ?? allModelNames ?? selectedFullName,
    props.triggerDetail,
  ]
    .filter(Boolean)
    .join(", ");
  const triggerButton = (
    <ComposerControl
      ref={triggerRef}
      size="sm"
      aria-label={triggerAriaLabel}
      data-chat-provider-model-picker="true"
      data-composer-shortcut={props.triggerShortcuts}
      data-model-selector-style={isSliderStyle ? "slider" : "menu"}
      className={cn(
        "min-w-0 shrink justify-between whitespace-nowrap",
        props.compact ? "max-w-42 shrink-0" : "max-w-48 sm:max-w-56",
        props.isComposerOwned && "max-w-56",
        props.triggerClassName,
      )}
      disabled={props.disabled}
    />
  );
  const triggerContent = (
    <>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {ActiveModelProviderIcon ? (
          <ActiveModelProviderIcon
            className={cn("size-4 shrink-0", props.activeProviderIconClassName)}
            aria-hidden
          />
        ) : activeEntry ? (
          <ProviderInstanceIcon
            driverKind={activeEntry.driverKind}
            displayName={activeEntry.displayName}
            accentColor={activeEntry.accentColor}
            showBadge={Boolean(activeEntry.accentColor)}
            className="size-4"
            iconClassName={cn("size-4", props.activeProviderIconClassName)}
            indicatorBackground="var(--input)"
            badgeClassName="right-[-0.125rem] bottom-[-0.125rem] h-3 min-w-3 px-0.5 text-5xs"
          />
        ) : null}
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                className="min-w-0 flex-1 overflow-hidden truncate"
                data-composer-control-label
                data-chat-provider-model-picker-label="true"
              />
            }
          >
            {triggerText}
          </TooltipTrigger>
          <TooltipPopup side="top">{triggerTooltipContent}</TooltipPopup>
        </Tooltip>
        {props.triggerSuffix ?? (primaryTraitLabel ? <span>{primaryTraitLabel}</span> : null)}
      </span>
      {props.isComposerOwned ? null : (
        <ChevronDownIcon aria-hidden="true" className="!ms-0 !-me-1 size-3 shrink-0 opacity-60" />
      )}
      {selectedModel?.isUnavailable && !selectedEntries ? (
        <Badge variant="outline" size="sm">
          <T context="badge on a model that cannot be selected">Unavailable</T>
        </Badge>
      ) : null}
    </>
  );

  const activeInstanceNeedsSetup =
    props.onOpenProviderSetup !== undefined &&
    activeEntry !== null &&
    shouldOfferModelPickerSetup(activeEntry, selectedInstanceOptions);

  const selectorMenuItems = (
    <>
      <MenuSub>
        <MenuSubTrigger className="grid grid-cols-[auto_minmax(0,1fr)_auto]">
          <span>
            <T context="menu section for choosing the provider">Provider</T>
          </span>
          <span className="flex min-w-0 items-center justify-end gap-2 text-muted-foreground">
            {selectedProviderGroup ? (
              <>
                {(() => {
                  const presentation = getModelProviderPresentation(
                    selectedProviderGroup.models[0] ?? { slug: "" },
                  );
                  const Icon = presentation?.Icon;
                  return Icon ? <Icon className="size-3.5" aria-hidden /> : null;
                })()}
                <span className="truncate">{selectedProviderGroup.label}</span>
              </>
            ) : (
              <T>Unavailable</T>
            )}
          </span>
        </MenuSubTrigger>
        <MenuSubPopup className="w-64">
          <MenuRadioGroup
            value={selectedProviderGroup?.id ?? ""}
            onValueChange={selectProviderGroup}
          >
            {providerGroups.map((group) => {
              const presentation = getModelProviderPresentation(group.models[0] ?? { slug: "" });
              const Icon = presentation?.Icon;
              const hasSelectableModel = group.models.some(
                (model) => !props.getModelDisabledReason?.(group.instanceId, model.slug),
              );
              return (
                <MenuRadioItem
                  key={group.id}
                  value={group.id}
                  hideIndicator
                  disabled={!hasSelectableModel}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {Icon ? (
                      <Icon className="size-4 shrink-0" aria-hidden />
                    ) : (
                      <ProviderInstanceIcon
                        driverKind={group.driverKind}
                        displayName={group.label}
                        className="size-4"
                        iconClassName="size-4"
                      />
                    )}
                    <span className="min-w-0 flex-1 truncate">{group.label}</span>
                    {group.id === selectedProviderGroup?.id ? (
                      <CheckIcon className="size-3.5 shrink-0" aria-hidden />
                    ) : null}
                  </span>
                </MenuRadioItem>
              );
            })}
          </MenuRadioGroup>
          {props.onAddProvider ? (
            <>
              <MenuSeparator />
              <MenuItem
                onClick={() => {
                  setIsMenuOpen(false);
                  props.onAddProvider?.();
                }}
              >
                <span className="min-w-0 flex-1 truncate">
                  <T context="menu item that opens provider setup to add a provider">
                    Add provider
                  </T>
                </span>
              </MenuItem>
            </>
          ) : null}
        </MenuSubPopup>
      </MenuSub>

      <MenuSub>
        <MenuSubTrigger className="grid grid-cols-[auto_minmax(0,1fr)_auto]">
          <span>
            <T context="menu section for choosing a model">Model</T>
          </span>
          <span className="truncate text-right text-muted-foreground">{selectedTriggerName}</span>
        </MenuSubTrigger>
        <MenuSubPopup className="w-72">
          {selectedProviderGroup ? (
            <ModelMenuItems
              environmentId={props.environmentId ?? null}
              instance={selectedProviderGroup.instance}
              models={selectedProviderGroup.models}
              isMultiSelect={isMultiSelect}
              isChecked={(model) => isModelChecked(selectedProviderGroup.instanceId, model)}
              disabledReason={(model) =>
                props.getModelDisabledReason?.(selectedProviderGroup.instanceId, model) ?? null
              }
              onPick={(model) => handleInstanceModelChange(selectedProviderGroup.instanceId, model)}
            />
          ) : null}
        </MenuSubPopup>
      </MenuSub>
      {activeInstanceNeedsSetup && activeEntry ? (
        <>
          <MenuSeparator />
          <MenuItem
            onClick={() => {
              setIsMenuOpen(false);
              props.onOpenProviderSetup?.(activeEntry.instanceId);
            }}
          >
            <span className="min-w-0 flex-1 truncate">
              <T context="menu item that opens provider setup">Open provider setup</T>
            </span>
          </MenuItem>
        </>
      ) : null}
      {traitsMenuContent ? (
        <>
          <MenuSeparator />
          {traitsMenuContent}
        </>
      ) : null}
      {props.footer ? (
        <>
          <MenuSeparator />
          {props.footer}
        </>
      ) : null}
    </>
  );

  const handleOpenChange = (open: boolean) => {
    if (props.disabled) {
      setIsMenuOpen(false);
      return;
    }
    setIsMenuOpen(open);
  };

  if (isSliderStyle) {
    return (
      <div
        className="flex shrink-0 items-center gap-0.5"
        data-slider-model-picker-trigger-group="true"
        data-fast-mode-supported={fastModeState?.supported ? "true" : "false"}
        data-fast-mode-enabled={fastModeState?.enabled ? "true" : "false"}
      >
        {fastModeTriggerControl ?? <UnsupportedFastModeControl placement="trigger" />}
        <Popover open={isMenuOpen} onOpenChange={handleOpenChange}>
          <PopoverTrigger render={triggerButton}>{triggerContent}</PopoverTrigger>
          <PopoverPopup
            side="top"
            align={props.popupAlign ?? "start"}
            sideOffset={8}
            className="w-72"
            data-slider-model-picker-content="true"
            {...(props.isComposerOwned ? composerFloatingLayerProps : {})}
          >
            <div className="p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <Menu open={isAdvancedMenuOpen} onOpenChange={setIsAdvancedMenuOpen}>
                  <MenuTrigger render={<Button type="button" size="sm" variant="ghost" />}>
                    <T context="button that opens the provider and model menu">Advanced</T>
                    <ChevronRightIcon className="size-3.5 opacity-60" aria-hidden />
                  </MenuTrigger>
                  <MenuPopup
                    side="right"
                    align="start"
                    className="w-72"
                    data-model-picker-content="true"
                  >
                    {selectorMenuItems}
                  </MenuPopup>
                </Menu>
                {fastModePopupControl ?? <UnsupportedFastModeControl placement="popup" />}
              </div>
              {traitsSliderContent ?? (
                <p className="px-1 pb-1 text-xs text-muted-foreground">
                  <T>
                    This model has no adjustable effort levels. Use Advanced to change provider or
                    model.
                  </T>
                </p>
              )}
              {props.footer ? <div className="mt-2">{props.footer}</div> : null}
              {!isMultiSelect ? (
                <ChatGptSharingControl provider={activeEntry?.snapshot ?? null} />
              ) : null}
            </div>
          </PopoverPopup>
        </Popover>
      </div>
    );
  }

  return (
    <Menu open={isMenuOpen} onOpenChange={handleOpenChange}>
      <MenuTrigger render={triggerButton}>{triggerContent}</MenuTrigger>
      <MenuPopup
        align={props.popupAlign ?? "start"}
        className="w-72"
        data-model-picker-content="true"
        {...(props.isComposerOwned ? composerFloatingLayerProps : {})}
      >
        {selectorMenuItems}
        {!isMultiSelect ? <ChatGptSharingControl provider={activeEntry?.snapshot ?? null} /> : null}
      </MenuPopup>
    </Menu>
  );
});
