import { thrownErrorMessage } from "@sparky/client-runtime/errors";
import { msg, useGT, useMessages } from "gt-react";

import {
  desktopLaunchAtLoginStateAtom,
  getDesktopLaunchAtLoginBridge,
  refreshDesktopLaunchAtLoginState,
} from "~/state/desktopLaunchAtLogin";
import { useEnvironmentQuery } from "~/state/query";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SettingsRow } from "./settingsLayout";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import { useSearchableSetting } from "./settingsSearch";

/** Desktop only. Turns the OS login item on or off, and whether it starts Sparky minimized. */
export function LaunchAtLoginSettingsRows() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const bridge = getDesktopLaunchAtLoginBridge();
  const query = useEnvironmentQuery(bridge ? desktopLaunchAtLoginStateAtom : null);
  const state = bridge ? query.data : undefined;

  if (!state?.supported) return null;

  const apply = (choice: { openAtLogin: boolean; startsMinimized: boolean }) => {
    if (!bridge) return;
    updateSettings({
      launchAtLogin: choice.openAtLogin,
      launchAtLoginMinimized: choice.startsMinimized,
    });
    bridge
      .set(choice)
      .catch((error: unknown) => {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(msg("Could not change launch at login")),
            description:
              error instanceof Error
                ? (thrownErrorMessage(error, m) ?? error.message)
                : m(msg("Something went wrong.")),
          }),
        );
      })
      .finally(refreshDesktopLaunchAtLoginState);
  };

  return (
    <>
      <SettingsRow
        {...searchableSetting("launch-at-login")}
        description={gt`Start Sparky when you sign in, so it is ready and waiting for agents.`}
        control={
          <Switch
            checked={state.openAtLogin}
            onCheckedChange={(checked) =>
              apply({ openAtLogin: checked, startsMinimized: settings.launchAtLoginMinimized })
            }
            aria-label={gt`Launch at login`}
          />
        }
      />
      {state.openAtLogin ? (
        <SettingsRow
          {...searchableSetting("launch-at-login-minimized")}
          description={gt`When Sparky starts at login, keep its window hidden until you open it.`}
          control={
            <Switch
              checked={state.startsMinimized}
              onCheckedChange={(checked) => apply({ openAtLogin: true, startsMinimized: checked })}
              aria-label={gt`Start minimized`}
            />
          }
        />
      ) : null}
    </>
  );
}
