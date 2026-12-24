import { thrownErrorMessage } from "@sparky/client-runtime/errors";
import { AuthEnvironmentMaintainScope, type DesktopWslState } from "@sparky/contracts";
import * as Cause from "effect/Cause";
import { settlePromise } from "@sparky/client-runtime/state/runtime";
import { T, Var, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import { usePrimaryEnvironmentId, useEnvironments } from "../../state/environments";
import { isDesktopLocalConnectionTarget } from "../../connection/desktopLocal";
import { useEnvironmentQuery } from "../../state/query";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { desktopWslAccessStateAtom, refreshDesktopWslState } from "../../state/desktopWslState";
import { toastManager, stackedThreadToast } from "../ui/toast";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { LocalEnvironmentSetting } from "./LocalEnvironmentSetting";
import { applyWslEnableSelection, isWslSettingsRowVisible } from "./ConnectionsSettings.logic";

const BACKEND_VALUE_DEFAULT_WSL = "backend:default-wsl";
const BACKEND_VALUE_WSL_OFF = "backend:wsl-off";

type PendingWslChange =
  | { readonly kind: "disable"; readonly wasWslOnly: boolean }
  | { readonly kind: "distro"; readonly nextDistro: string | null }
  | { readonly kind: "enable"; readonly nextDistro: string | null }
  | { readonly kind: "wsl-only"; readonly nextValue: boolean };

/**
 * The local machine's settings that remain after remote environments were removed: the local
 * environment switch and, on Windows, the WSL backend. Only the desktop app has them.
 */
export function LocalBackendSettings() {
  const desktopBridge = window.desktopBridge;
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const canMaintain = useEnvironmentScope(primaryEnvironmentId, AuthEnvironmentMaintainScope);
  const canManageLocalBackend = !isLocalEnvironmentDisabled() && canMaintain;
  const desktopWsl = useEnvironmentQuery(
    desktopBridge && canManageLocalBackend ? desktopWslAccessStateAtom : null,
  );
  const desktopWslState: DesktopWslState | null = desktopWsl.data ?? null;
  const [isUpdatingWslBackend, setIsUpdatingWslBackend] = useState(false);
  const [desktopWslMutationError, setDesktopWslMutationError] = useState<string | null>(null);
  const desktopWslError = desktopWslMutationError ?? desktopWsl.error;
  const [pendingWslChange, setPendingWslChange] = useState<PendingWslChange | null>(null);
  const { environments } = useEnvironments();
  // Switching the WSL backend off would drop a saved registration that points at it.
  const hasWslRegistrationToLose = environments.some((environment) =>
    isDesktopLocalConnectionTarget(environment.entry.target),
  );

  if (!desktopBridge) return null;

  const applyWslSettingChange = async (apply: () => Promise<DesktopWslState>) => {
    if (
      primaryEnvironmentId === null ||
      !readEnvironmentScope(primaryEnvironmentId, AuthEnvironmentMaintainScope)
    )
      return;
    setIsUpdatingWslBackend(true);
    setDesktopWslMutationError(null);
    const settled = await settlePromise(async () => {
      await apply();
      refreshDesktopWslState();
    });
    if (settled._tag === "Failure") {
      const error = Cause.squash(settled.cause);
      const message =
        error instanceof Error
          ? (thrownErrorMessage(error, m) ?? error.message)
          : gt`Failed to update WSL backend.`;
      setDesktopWslMutationError(message);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not change WSL backend`,
          description: message,
        }),
      );
      refreshDesktopWslState();
    }
    setIsUpdatingWslBackend(false);
  };

  const handleSelectWslMode = (value: string) => {
    if (!desktopWslState) return;
    const defaultDistroName =
      desktopWslState.distros.find((distro) => distro.isDefault)?.name ?? null;
    if (value === BACKEND_VALUE_WSL_OFF) {
      if (!desktopWslState.enabled && !desktopWslState.wslOnly) return;
      const wasWslOnly = desktopWslState.wslOnly;
      if (hasWslRegistrationToLose || wasWslOnly) {
        setPendingWslChange({ kind: "disable", wasWslOnly });
        return;
      }
      void applyWslSettingChange(() => desktopBridge.setWslBackendEnabled(false));
      return;
    }
    const nextDistro = value === BACKEND_VALUE_DEFAULT_WSL ? null : value;
    const resolvedNext = nextDistro ?? defaultDistroName;
    if (!desktopWslState.enabled) {
      setPendingWslChange({ kind: "enable", nextDistro });
      return;
    }
    const resolvedCurrent = desktopWslState.distro ?? defaultDistroName;
    if (resolvedCurrent === resolvedNext) return;
    if (hasWslRegistrationToLose || desktopWslState.wslOnly) {
      setPendingWslChange({ kind: "distro", nextDistro });
      return;
    }
    void applyWslSettingChange(() => desktopBridge.setWslDistro(nextDistro));
  };

  const handleConfirmEnableWsl = (mode: "both" | "wsl-only") => {
    if (!pendingWslChange || pendingWslChange.kind !== "enable") return;
    const nextDistro = pendingWslChange.nextDistro;
    setPendingWslChange(null);
    const persistedDistro = desktopWslState?.distro ?? null;
    void applyWslSettingChange(() =>
      applyWslEnableSelection({ bridge: desktopBridge, mode, nextDistro, persistedDistro }),
    );
  };

  const handleToggleWslOnly = (enabled: boolean) => {
    if (!desktopWslState || desktopWslState.wslOnly === enabled) return;
    setPendingWslChange({ kind: "wsl-only", nextValue: enabled });
  };

  const handleConfirmWslChange = () => {
    if (!pendingWslChange || pendingWslChange.kind === "enable") return;
    const change = pendingWslChange;
    setPendingWslChange(null);
    if (change.kind === "disable") {
      void applyWslSettingChange(async () => {
        const next = await desktopBridge.setWslBackendEnabled(false);
        if (change.wasWslOnly) return await desktopBridge.setWslOnly(false);
        return next;
      });
      return;
    }
    if (change.kind === "distro") {
      void applyWslSettingChange(() => desktopBridge.setWslDistro(change.nextDistro));
      return;
    }
    void applyWslSettingChange(() => desktopBridge.setWslOnly(change.nextValue));
  };

  const wslRow = (() => {
    if (!desktopWslState) {
      if (
        isWslSettingsRowVisible({ state: null, error: desktopWslError ?? null }) &&
        canManageLocalBackend
      ) {
        return (
          <SettingsRow
            {...searchableSetting("wsl-backend")}
            description={gt`Couldn't load the WSL backend state.`}
            status={<span className="block text-destructive">{desktopWslError}</span>}
            control={
              <Button size="sm" variant="outline" onClick={() => refreshDesktopWslState()}>
                <T>Retry</T>
              </Button>
            }
          />
        );
      }
      return null;
    }
    if (!isWslSettingsRowVisible({ state: desktopWslState, error: desktopWslError ?? null }))
      return null;
    if (!desktopWslState.available) {
      return (
        <SettingsRow
          {...searchableSetting("wsl-backend")}
          description={gt`WSL is unavailable, so Windows is running instead. Turn WSL off to clear this preference.`}
          status={
            desktopWslError ? (
              <span className="block text-destructive">{desktopWslError}</span>
            ) : null
          }
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={isUpdatingWslBackend}
              onClick={() => handleSelectWslMode(BACKEND_VALUE_WSL_OFF)}
            >
              <T>Switch to Windows</T>
            </Button>
          }
        />
      );
    }
    const defaultDistroName =
      desktopWslState.distros.find((distro) => distro.isDefault)?.name ?? null;
    const selectValue = !desktopWslState.enabled
      ? BACKEND_VALUE_WSL_OFF
      : (desktopWslState.distro ?? defaultDistroName ?? BACKEND_VALUE_DEFAULT_WSL);
    const selectLabel =
      selectValue === BACKEND_VALUE_WSL_OFF
        ? gt({ context: "WSL backend is off" })`Off`
        : selectValue === BACKEND_VALUE_DEFAULT_WSL
          ? gt`Default distro`
          : selectValue;
    return (
      <>
        <SettingsRow
          {...searchableSetting("wsl-backend")}
          description={gt`Run the selected WSL distro alongside Windows. Projects remain on their current filesystem.`}
          status={
            desktopWslError ? (
              <span className="block text-destructive">{desktopWslError}</span>
            ) : desktopWslState.preflightError ? (
              <span className="block text-destructive">
                <T>
                  WSL backend couldn't start: <Var>{desktopWslState.preflightError}</Var>
                </T>
              </span>
            ) : null
          }
          control={
            <Select
              value={selectValue}
              onValueChange={(value) => {
                if (typeof value !== "string") return;
                handleSelectWslMode(value);
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-56"
                aria-label={gt`WSL backend`}
                disabled={isUpdatingWslBackend}
              >
                <SelectValue>{selectLabel}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem hideIndicator value={BACKEND_VALUE_WSL_OFF}>
                  {gt({ context: "WSL backend is off" })`Off`}
                </SelectItem>
                {desktopWslState.distros.length === 0 ? (
                  <SelectItem hideIndicator value={BACKEND_VALUE_DEFAULT_WSL}>
                    <T>Default distro</T>
                  </SelectItem>
                ) : (
                  desktopWslState.distros.map((distro) => (
                    <SelectItem hideIndicator key={distro.name} value={distro.name}>
                      {distro.name}
                      {distro.isDefault ? ` ${gt`(default)`}` : ""}
                    </SelectItem>
                  ))
                )}
              </SelectPopup>
            </Select>
          }
        />
        {desktopWslState.enabled ? (
          <SettingsRow
            title={gt`WSL only`}
            description={gt`Run only the WSL backend. Sparky restarts when this changes.`}
            className="bg-muted/20 pl-7 sm:pl-8"
            control={
              <Switch
                checked={desktopWslState.wslOnly}
                disabled={isUpdatingWslBackend}
                onCheckedChange={(checked) => handleToggleWslOnly(checked)}
                aria-label={gt`Run WSL only`}
              />
            }
          />
        ) : null}
      </>
    );
  })();

  return (
    <>
      <LocalEnvironmentSetting />
      {canManageLocalBackend ? wslRow : null}
      <AlertDialog
        open={pendingWslChange !== null && canManageLocalBackend}
        onOpenChange={(open) => {
          if (isUpdatingWslBackend) return;
          if (!open) setPendingWslChange(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingWslChange?.kind === "disable"
                ? pendingWslChange.wasWslOnly
                  ? gt`Turn off WSL and switch back to Windows?`
                  : gt`Disable WSL backend?`
                : pendingWslChange?.kind === "distro"
                  ? gt`Switch WSL distro?`
                  : pendingWslChange?.kind === "enable"
                    ? gt`Start the WSL backend`
                    : pendingWslChange?.nextValue
                      ? gt`Run only the WSL backend?`
                      : gt`Re-enable the Windows backend?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingWslChange?.kind === "disable"
                ? pendingWslChange.wasWslOnly
                  ? gt`Sparky will restart on the Windows backend. Threads and projects opened against WSL stay safe inside the distro and become available again when you re-enable WSL.`
                  : gt`The WSL backend will stop. Threads and projects opened against WSL stay safe inside the distro, but they'll be unavailable in Sparky until you re-enable WSL.`
                : pendingWslChange?.kind === "distro"
                  ? gt`Sparky will restart the WSL backend on the new distro. Sessions still running on the current distro will be interrupted.`
                  : pendingWslChange?.kind === "enable"
                    ? gt`Run the WSL backend alongside the Windows one, or stop the Windows backend and use only WSL? You can change this later from Settings.`
                    : pendingWslChange?.nextValue
                      ? gt`Sparky will restart and start only the WSL backend. Your Windows-side projects won't be accessible until you turn this off again.`
                      : gt`Sparky will restart and bring the Windows backend back up alongside WSL.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose
              disabled={isUpdatingWslBackend}
              render={<Button variant="outline" disabled={isUpdatingWslBackend} />}
            >
              <T>Cancel</T>
            </AlertDialogClose>
            {pendingWslChange?.kind === "enable" ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => handleConfirmEnableWsl("wsl-only")}
                  disabled={isUpdatingWslBackend || !canManageLocalBackend}
                >
                  {isUpdatingWslBackend ? (
                    <>
                      <Spinner size="sm" />
                      <T>Applying…</T>
                    </>
                  ) : (
                    gt`Use only WSL`
                  )}
                </Button>
                <Button
                  variant="default"
                  onClick={() => handleConfirmEnableWsl("both")}
                  disabled={isUpdatingWslBackend || !canManageLocalBackend}
                >
                  {isUpdatingWslBackend ? (
                    <>
                      <Spinner size="sm" />
                      <T>Applying…</T>
                    </>
                  ) : (
                    gt`Run both backends`
                  )}
                </Button>
              </>
            ) : (
              <Button
                variant={
                  pendingWslChange?.kind === "disable" ||
                  (pendingWslChange?.kind === "wsl-only" && pendingWslChange.nextValue)
                    ? "destructive"
                    : "default"
                }
                disabled={isUpdatingWslBackend || !canManageLocalBackend}
                onClick={handleConfirmWslChange}
              >
                {isUpdatingWslBackend ? (
                  <>
                    <Spinner size="sm" />
                    <T>Applying…</T>
                  </>
                ) : (
                  gt`Continue`
                )}
              </Button>
            )}
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
