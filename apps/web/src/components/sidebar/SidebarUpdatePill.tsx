import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@sparky/client-runtime/errors";
import { managedUpdatesDenial } from "@sparky/client-runtime/contract-labels";
import { type DesktopBridge, type DesktopUpdateState } from "@sparky/contracts";
import { desktopDownloadPage } from "@sparky/shared/cliRelease";
import type { AtomRegistry } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { ArrowUpCircleIcon, ClockIcon, TriangleAlertIcon } from "lucide-react";
import { getMessages, msg, T, useGT, useMessages } from "gt-react";
import { type ComponentProps, type ReactNode, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { isElectron } from "../../env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { cn } from "../../lib/utils";
import { ensureLocalApi } from "../../localApi";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import {
  desktopUpdateInstallWaitAtom,
  localAgentStateAtom,
} from "../../state/desktopUpdateInstallWait";
import { usePrimaryManagedPolicy } from "../../state/managedPolicy";
import { primaryServerSettingsAtom } from "../../state/server";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  canCheckForUpdate,
  getArm64IntelBuildWarningDescription,
  getDesktopUpdateActionError,
  getDesktopUpdateButtonTooltip,
  getDesktopUpdateDisabledReason,
  getDesktopUpdateDownloadedVersion,
  getDesktopUpdateIdleTooltip,
  getDesktopUpdateInstallConfirmationMessage,
  installDesktopUpdate,
  isDesktopUpdateButtonDisabled,
  manualUpdateGuidance,
  resolveDesktopUpdateButtonAction,
  shouldShowArm64IntelBuildWarning,
} from "../desktopUpdate.logic";
import { showDesktopUpdateDownloadedToast } from "../desktopUpdate.toast";
import { providerUpdateCheckFailedAtom, useCheckProviderUpdates } from "../ProviderUpdatesAction";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Popover,
  PopoverCreateHandle,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "../ui/popover";
import { SidebarMenuItem } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  DesktopUpdateStatusIcon,
  type DesktopUpdateStatusIconState,
  shouldContinueDesktopUpdateCheckAnimation,
  shouldShowDesktopUpdateCheckIcon,
} from "./DesktopUpdateStatusIcon";
import { SidebarUpdateReleaseNotes } from "./SidebarUpdateReleaseNotes";
import { SkyDoveSidebarButton, useHasSkyDoveEntry } from "./SkyDoveSidebarButton";
import { SidebarWhatsNewPill } from "./SidebarWhatsNew";

type SidebarUpdatePopoverChangeDetails = Parameters<
  NonNullable<ComponentProps<typeof Popover>["onOpenChange"]>
>[1];
type SidebarUpdatePopoverHandle = ReturnType<typeof PopoverCreateHandle>;
export type ReportLocalUpdateError = (title: string, description: string) => void;

function shouldUseSidebarUpdateReleaseNotesPopover(
  showUpdateDetails: boolean,
  state: DesktopUpdateState | null,
): boolean {
  return showUpdateDetails && (state?.releaseNotes.length ?? 0) > 0;
}

function handleSidebarUpdateReleaseNotesPopoverOpenChange(
  _open: boolean,
  details: Pick<SidebarUpdatePopoverChangeDetails, "reason" | "cancel">,
): void {
  if (details.reason === "trigger-press") details.cancel();
}

function openSidebarUpdateReleaseNotesPopoverOnForwardTab(
  event: { readonly key: string; readonly shiftKey: boolean },
  handle: Pick<SidebarUpdatePopoverHandle, "open">,
  triggerId: string,
): void {
  if (event.key !== "Tab" || event.shiftKey) return;
  // Hover-open popovers do not manage focus. Promote this one before native Tab runs.
  flushSync(() => handle.open(triggerId));
}

function resolveSidebarUpdatePresentation({
  action,
  isDownloading,
  showCheckIcon,
}: {
  readonly action: ReturnType<typeof resolveDesktopUpdateButtonAction>;
  readonly isDownloading: boolean;
  readonly showCheckIcon: boolean;
}) {
  const showUpdateDetails = action !== "none" || isDownloading;
  const iconStatus: DesktopUpdateStatusIconState = showCheckIcon
    ? "checking"
    : isDownloading
      ? "downloading"
      : action === "install"
        ? "downloaded"
        : action === "download"
          ? "available"
          : "idle";

  return {
    iconStatus,
    showUpdateDetails,
    showUpdateIconState: showUpdateDetails && !showCheckIcon,
  } as const;
}

export function SidebarUpdateArchitectureWarning() {
  return isElectron ? <SidebarUpdateArchitectureWarningContent /> : null;
}

function SidebarUpdateArchitectureWarningContent() {
  const state = useDesktopUpdateState();
  const messages = useMessages();
  const visible = shouldShowArm64IntelBuildWarning(state);
  const description =
    state && visible ? getArm64IntelBuildWarningDescription(state, messages) : null;

  if (!visible || !description) return null;

  return (
    <Alert variant="warning">
      <TriangleAlertIcon />
      <AlertTitle>
        <T>Intel build on Apple Silicon</T>
      </AlertTitle>
      <AlertDescription>{description}</AlertDescription>
    </Alert>
  );
}

const toastUpdateError: ReportLocalUpdateError = (title, description) => {
  toastManager.add(stackedThreadToast({ type: "error", title, description }));
};

export async function downloadLocalUpdate(
  bridge: DesktopBridge,
  {
    notifyDownloaded,
    reportError = toastUpdateError,
  }: { readonly notifyDownloaded: boolean; readonly reportError?: ReportLocalUpdateError },
): Promise<string | null> {
  try {
    const result = await bridge.downloadUpdate();
    if (result.completed && notifyDownloaded) {
      showDesktopUpdateDownloadedToast(bridge, result.state, await getMessages());
    }
    const actionError = getDesktopUpdateActionError(result);
    if (actionError)
      reportError((await getMessages())(msg("Could not download update")), actionError);
    return result.completed ? getDesktopUpdateDownloadedVersion(result.state) : null;
  } catch (error) {
    const m = await getMessages();
    reportError(
      m(msg("Could not start update download")),
      thrownErrorMessage(error, m) ?? m(msg("An unexpected error occurred.")),
    );
    return null;
  }
}

async function installLocalUpdate(
  bridge: DesktopBridge,
  expectedVersion: string,
  reportError: ReportLocalUpdateError = toastUpdateError,
): Promise<boolean> {
  try {
    const result = await installDesktopUpdate(bridge, expectedVersion);
    if (result.completed && result.accepted) return true;
    const m = await getMessages();
    const actionError = getDesktopUpdateActionError(result, expectedVersion, m);
    if (actionError) {
      reportError(m(msg("Could not install update")), actionError);
      return false;
    }
    return result.accepted;
  } catch (error) {
    const m = await getMessages();
    reportError(
      m(msg("Could not install update")),
      thrownErrorMessage(error, m) ?? m(msg("Install failed.")),
    );
    return false;
  }
}

export async function confirmAndInstallLocalUpdate(
  bridge: DesktopBridge,
  state: DesktopUpdateState,
) {
  const version = state.downloadedVersion;
  if (!version) return;
  const waitsForAgents =
    appAtomRegistry.get(primaryServerSettingsAtom).installUpdateWhenAgentsIdle &&
    appAtomRegistry.get(localAgentStateAtom) === "working";
  const m = await getMessages();
  try {
    const confirmed = await ensureLocalApi().dialogs.confirm(
      getDesktopUpdateInstallConfirmationMessage(state, m, waitsForAgents),
      { initialFocus: "confirm" },
    );
    if (!confirmed) return;
  } catch (error) {
    toastUpdateError(
      m(msg("Could not confirm update")),
      thrownErrorMessage(error, m) ?? m(msg("Update confirmation failed.")),
    );
    return;
  }
  if (waitsForAgents) appAtomRegistry.set(desktopUpdateInstallWaitAtom, version);
  else await installLocalUpdate(bridge, version);
}

const INSTALL_AFTER_AGENTS_QUIET_MS = 5_000;

function installWaitingUpdate(registry: AtomRegistry.AtomRegistry) {
  const version = registry.get(desktopUpdateInstallWaitAtom);
  const bridge = window.desktopBridge;
  registry.set(desktopUpdateInstallWaitAtom, null);
  if (version !== null && bridge) void installLocalUpdate(bridge, version);
}

/**
 * Installs a waiting update once no agent on this machine has been working for a few seconds.
 * A dropped connection reads as unknown and keeps waiting, since agents may still be working.
 */
export function startDesktopUpdateInstallWaiter(registry: AtomRegistry.AtomRegistry): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const update = () => {
    if (
      registry.get(desktopUpdateInstallWaitAtom) === null ||
      registry.get(localAgentStateAtom) !== "idle"
    ) {
      clearTimeout(timer);
      timer = undefined;
      return;
    }
    timer ??= setTimeout(() => installWaitingUpdate(registry), INSTALL_AFTER_AGENTS_QUIET_MS);
  };
  const unsubscribes = [
    registry.subscribe(desktopUpdateInstallWaitAtom, update),
    registry.subscribe(localAgentStateAtom, update),
  ];
  update();
  return () => {
    clearTimeout(timer);
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}

function InstallWaitingNotice() {
  const gt = useGT();
  return (
    <SidebarMenuItem data-sidebar-update="" className="ms-auto shrink-0">
      <Popover>
        <PopoverTrigger
          render={
            <Button
              variant="outline"
              size="icon-sm-pill"
              aria-label={gt`Update waiting for running agents`}
            />
          }
        >
          <ClockIcon />
        </PopoverTrigger>
        <PopoverPopup side="top" align="end" width="md">
          <PopoverTitle>
            <T>Update waiting for running agents</T>
          </PopoverTitle>
          <p className="mt-2 text-sm text-muted-foreground">
            <T>Sparky restarts once no agent has been working for a few seconds.</T>
          </p>
          <div className="mt-3 flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => appAtomRegistry.set(desktopUpdateInstallWaitAtom, null)}
            >
              <T>Cancel</T>
            </Button>
            <Button size="sm" onClick={() => installWaitingUpdate(appAtomRegistry)}>
              <T>Restart now</T>
            </Button>
          </div>
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
}

function ManualUpdateNotice({
  version,
  channel,
}: {
  version: string;
  channel: DesktopUpdateState["channel"];
}) {
  const gt = useGT();
  const messages = useMessages();
  const [dismissed, dismiss] = useLocalStorage("sparky:dismissed-manual-update", "", Schema.String);
  if (dismissed === version) return null;
  const title = gt`Update ${{ version }} available`;
  return (
    <SidebarMenuItem data-sidebar-update="" className="ms-auto shrink-0">
      <Popover>
        <PopoverTrigger
          render={
            <Button
              variant="warning-outline"
              size="icon-sm-pill"
              aria-label={gt`Manual update required`}
            />
          }
        >
          <ArrowUpCircleIcon />
        </PopoverTrigger>
        <PopoverPopup side="top" align="end" width="md">
          <PopoverTitle>{title}</PopoverTitle>
          <p className="mt-2 text-sm text-muted-foreground">{messages(manualUpdateGuidance)}</p>
          <div className="mt-3 flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => dismiss(version)}>
              <T>Dismiss</T>
            </Button>
            <Button
              size="sm"
              onClick={() => void ensureLocalApi().shell.openExternal(desktopDownloadPage(channel))}
            >
              <T>Open downloads</T>
            </Button>
          </div>
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
}

export function SidebarUpdatePill() {
  return <SidebarUpdateControl />;
}

function SidebarUpdateControl() {
  const state = useDesktopUpdateState();
  const gt = useGT();
  const messages = useMessages();
  // The desktop updates this machine, whose policy the primary environment reports.
  const updatesDenial = managedUpdatesDenial(usePrimaryManagedPolicy(), messages);
  const waitingVersion = useAtomValue(desktopUpdateInstallWaitAtom);
  const [isActionPending, setIsActionPending] = useState(false);
  const [providerCheck, setProviderCheck] = useState<"button" | null>(null);
  const isCheckingProviders = providerCheck === "button";
  const [checkAnimationKey, setCheckAnimationKey] = useState(0);
  const [releaseNotesPopoverHandle] = useState(() => PopoverCreateHandle());
  const suppressReleaseNotesFocusOpen = useRef(false);
  const releaseNotesPopupRef = useRef<HTMLDivElement>(null);
  const releaseNotesTriggerId = useId();
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  const updateStatus = state?.enabled ? state.status : undefined;
  const [isCheckAnimationLatched, setIsCheckAnimationLatched] = useState(
    () => !prefersReducedMotion && updateStatus === "checking",
  );
  const [latchInputs, setLatchInputs] = useState({ prefersReducedMotion, updateStatus });
  if (
    latchInputs.prefersReducedMotion !== prefersReducedMotion ||
    latchInputs.updateStatus !== updateStatus
  ) {
    setLatchInputs({ prefersReducedMotion, updateStatus });
    if (prefersReducedMotion) {
      setIsCheckAnimationLatched(false);
    } else if (updateStatus === "checking") {
      setIsCheckAnimationLatched(true);
    }
  }

  const action = state ? resolveDesktopUpdateButtonAction(state) : "none";
  const isDownloading = state?.status === "downloading";
  const checkProviderUpdates = useCheckProviderUpdates();
  const providerCheckFailed = useAtomValue(providerUpdateCheckFailedAtom);
  const showCheckIcon = shouldShowDesktopUpdateCheckIcon({
    isAnimationLatched: isCheckAnimationLatched,
    isChecking: updateStatus === "checking" || isCheckingProviders,
    prefersReducedMotion,
  });
  const { iconStatus, showUpdateDetails, showUpdateIconState } = resolveSidebarUpdatePresentation({
    action,
    isDownloading,
    showCheckIcon,
  });
  const idleTooltip =
    !showUpdateDetails && !showCheckIcon
      ? getDesktopUpdateIdleTooltip(state, updatesDenial, messages)
      : null;
  const tooltip = showUpdateDetails
    ? state
      ? getDesktopUpdateButtonTooltip(state, messages)
      : gt`Update available`
    : showCheckIcon
      ? gt`Checking for updates…`
      : (idleTooltip?.title ?? gt`Check for updates`);
  const disabled = showCheckIcon
    ? true
    : showUpdateDetails
      ? isDesktopUpdateButtonDisabled(state)
      : !canCheckForUpdate(state);
  const isInteractionDisabled = disabled || isActionPending;
  const showReleaseNotesPopover = shouldUseSidebarUpdateReleaseNotesPopover(
    showUpdateDetails,
    state,
  );

  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
  const [releaseNotesTriggerFocusVisible, setReleaseNotesTriggerFocusVisible] = useState(false);
  // Release notes close when they stop applying, and open when they start
  // applying while the trigger already holds keyboard focus.
  const [releaseNotesShownBefore, setReleaseNotesShownBefore] = useState(showReleaseNotesPopover);
  if (releaseNotesShownBefore !== showReleaseNotesPopover) {
    setReleaseNotesShownBefore(showReleaseNotesPopover);
    setReleaseNotesOpen(showReleaseNotesPopover && releaseNotesTriggerFocusVisible);
  }

  const handleAction = async () => {
    const bridge = window.desktopBridge;
    if (isInteractionDisabled) return;

    if (!bridge || !state) return;
    setIsActionPending(true);

    if (action === "download") {
      void downloadLocalUpdate(bridge, { notifyDownloaded: true }).finally(() =>
        setIsActionPending(false),
      );
      return;
    }

    if (action === "install") {
      void confirmAndInstallLocalUpdate(bridge, state).finally(() => setIsActionPending(false));
      return;
    }

    if (!prefersReducedMotion) {
      setIsCheckAnimationLatched(true);
      setCheckAnimationKey((key) => key + 1);
    }
    const appCheck = bridge
      .checkForUpdate()
      .then((result) => {
        if (result.checked) return;
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not check for updates`,
            description:
              updatesDenial ??
              result.state.message ??
              gt`Automatic updates are not available in this build.`,
          }),
        );
      })
      .catch((error) => {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not check for updates`,
            description: thrownErrorMessage(error, messages) ?? gt`Update check failed.`,
          }),
        );
      });
    setProviderCheck("button");
    const providersChecked = checkProviderUpdates().finally(() => setProviderCheck(null));
    void Promise.allSettled([appCheck, providersChecked]).then(() => setIsActionPending(false));
  };

  const handleCheckAnimationIteration = () => {
    setIsCheckAnimationLatched(
      shouldContinueDesktopUpdateCheckAnimation({
        isChecking: updateStatus === "checking" || isCheckingProviders,
        prefersReducedMotion,
      }),
    );
  };

  const manualVersion =
    state?.status === "manual" && !updatesDenial ? state.availableVersion : null;
  // Settings also offers the retry, so a failed check leaves this place to SkyDove.
  const hasSkyDoveEntry = useHasSkyDoveEntry();
  const canRetryUpdateCheck =
    isElectron &&
    !hasSkyDoveEntry &&
    state?.enabled === true &&
    (state.status === "error" || providerCheckFailed) &&
    getDesktopUpdateDisabledReason(state, updatesDenial, messages) === null;

  let control: ReactNode = null;
  if (canRetryUpdateCheck || showUpdateDetails || showCheckIcon) {
    const statusIcon = (
      <DesktopUpdateStatusIcon
        key={showCheckIcon ? checkAnimationKey : iconStatus}
        downloadPercent={state?.downloadPercent ?? null}
        isCheckAnimating={showCheckIcon && !prefersReducedMotion}
        onCheckAnimationIteration={handleCheckAnimationIteration}
        status={iconStatus}
      />
    );

    const updateButton = (
      <button
        type="button"
        aria-label={
          idleTooltip?.detail ? gt`${{ tooltip }}: ${{ detail: idleTooltip.detail }}` : tooltip
        }
        aria-disabled={isInteractionDisabled || undefined}
        className={cn(
          "inline-flex size-8 items-center justify-center rounded-full outline-hidden ring-ring transition-colors focus-visible:ring-2 focus-visible:ring-inset",
          isInteractionDisabled ? "cursor-not-allowed" : "cursor-pointer",
          showUpdateIconState
            ? cn(
                "bg-sidebar-control-surface text-sidebar-foreground",
                !isInteractionDisabled && "hover:bg-sidebar-row-hover",
              )
            : cn(
                "text-(--sidebar-icon-color)",
                !isInteractionDisabled &&
                  "hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
              ),
          disabled && !showUpdateIconState && "opacity-60",
        )}
        onClick={handleAction}
        onBlur={() => {
          suppressReleaseNotesFocusOpen.current = false;
          setReleaseNotesTriggerFocusVisible(false);
        }}
        onFocus={(event) => {
          const focusVisible = event.currentTarget.matches(":focus-visible");
          setReleaseNotesTriggerFocusVisible(focusVisible);
          if (!showReleaseNotesPopover || !focusVisible) return;
          if (suppressReleaseNotesFocusOpen.current) {
            suppressReleaseNotesFocusOpen.current = false;
            return;
          }
          flushSync(() => releaseNotesPopoverHandle.open(releaseNotesTriggerId));
        }}
        onKeyDown={(event) => {
          if (!showReleaseNotesPopover) return;
          openSidebarUpdateReleaseNotesPopoverOnForwardTab(
            event,
            releaseNotesPopoverHandle,
            releaseNotesTriggerId,
          );
        }}
      >
        {statusIcon}
      </button>
    );

    control = (
      <SidebarMenuItem
        data-sidebar-update=""
        className="ms-auto shrink-0 [[data-sidebar-update]+&]:ms-0"
      >
        <Popover
          handle={releaseNotesPopoverHandle}
          open={releaseNotesOpen && showReleaseNotesPopover}
          triggerId={releaseNotesTriggerId}
          onOpenChange={(open, details) => {
            if (open && !showReleaseNotesPopover) {
              details.cancel();
              return;
            }
            handleSidebarUpdateReleaseNotesPopoverOpenChange(open, details);
            if (!details.isCanceled) setReleaseNotesOpen(open);
          }}
        >
          <Tooltip disabled={showReleaseNotesPopover}>
            <TooltipTrigger
              id={releaseNotesTriggerId}
              render={
                <PopoverTrigger
                  {...(!showReleaseNotesPopover
                    ? {
                        "aria-controls": undefined,
                        "aria-expanded": undefined,
                        "aria-haspopup": undefined,
                      }
                    : {})}
                  closeDelay={150}
                  handle={releaseNotesPopoverHandle}
                  id={releaseNotesTriggerId}
                  openOnHover={showReleaseNotesPopover}
                  render={updateButton}
                />
              }
            />
            {!showReleaseNotesPopover ? (
              <TooltipPopup
                align="center"
                side="top"
                variant={showUpdateDetails ? "glass" : "default"}
              >
                {idleTooltip?.detail ? (
                  <div className="text-left">
                    <div className="font-medium">{idleTooltip.title}</div>
                    <div className="text-muted-foreground">{idleTooltip.detail}</div>
                  </div>
                ) : (
                  <span className="whitespace-pre-line">{tooltip}</span>
                )}
              </TooltipPopup>
            ) : null}
          </Tooltip>
          {showReleaseNotesPopover && state ? (
            <PopoverPopup
              align="center"
              aria-label={gt`Update release notes`}
              initialFocus={false}
              onKeyDownCapture={(event) => {
                if (
                  event.key === "Escape" &&
                  releaseNotesPopupRef.current?.contains(document.activeElement)
                ) {
                  suppressReleaseNotesFocusOpen.current = true;
                }
              }}
              ref={releaseNotesPopupRef}
              side="top"
              tooltipStyle
            >
              <SidebarUpdateReleaseNotes shell={window.desktopBridge} state={state} />
            </PopoverPopup>
          ) : null}
        </Popover>
      </SidebarMenuItem>
    );
  }

  return (
    <>
      {manualVersion && state ? (
        <ManualUpdateNotice version={manualVersion} channel={state.channel} />
      ) : null}
      {hasSkyDoveEntry ? <SkyDoveSidebarButton /> : null}
      {waitingVersion !== null ? <InstallWaitingNotice /> : control}
      <SidebarWhatsNewPill
        updateSignShown={waitingVersion !== null || control !== null || manualVersion !== null}
      />
    </>
  );
}
