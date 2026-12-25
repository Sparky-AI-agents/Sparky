/** Passed to Sparky when the login item starts it minimized (Windows; macOS uses wasOpenedAtLogin). */
export const START_HIDDEN_ARG = "--hidden";

export interface LaunchAtLoginChoice {
  readonly openAtLogin: boolean;
  readonly startsMinimized: boolean;
}

/**
 * The live login item. Windows reports `openAtLogin` only for the exact args it was set with, so
 * the executable-wide flag is used instead and the hidden arg is read from its launch items.
 * macOS does not report whether the item starts hidden, so the saved choice stands in for it.
 */
export function readLaunchAtLogin(
  platform: NodeJS.Platform,
  login: Electron.LoginItemSettings,
  savedStartsMinimized: boolean,
): LaunchAtLoginChoice {
  if (platform === "win32") {
    const openAtLogin = login.executableWillLaunchAtLogin;
    return {
      openAtLogin,
      startsMinimized:
        openAtLogin && login.launchItems.some((item) => item.args.includes(START_HIDDEN_ARG)),
    };
  }
  return {
    openAtLogin: login.openAtLogin,
    startsMinimized: login.openAtLogin && savedStartsMinimized,
  };
}

export function loginItemSettingsFor(choice: LaunchAtLoginChoice): Electron.Settings {
  const startsMinimized = choice.openAtLogin && choice.startsMinimized;
  return {
    openAtLogin: choice.openAtLogin,
    args: startsMinimized ? [START_HIDDEN_ARG] : [],
  };
}

/** Whether this launch is the login item starting Sparky minimized, so its first window stays hidden. */
export function launchedMinimized(input: {
  readonly platform: NodeJS.Platform;
  readonly argv: ReadonlyArray<string>;
  readonly wasOpenedAtLogin: boolean;
  readonly saved: { readonly launchAtLogin: boolean; readonly launchAtLoginMinimized: boolean };
}): boolean {
  if (input.argv.includes(START_HIDDEN_ARG)) return true;
  return (
    input.platform === "darwin" &&
    input.wasOpenedAtLogin &&
    input.saved.launchAtLogin &&
    input.saved.launchAtLoginMinimized
  );
}
