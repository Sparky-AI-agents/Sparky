import {
  DEFAULT_CLIENT_SETTINGS,
  type ClientSettings,
  type DesktopLaunchAtLoginSetInput,
  type DesktopLaunchAtLoginState,
} from "@sparky/contracts";
import * as HostProcess from "@sparky/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ElectronApp from "../electron/ElectronApp.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import { launchedMinimized, loginItemSettingsFor, readLaunchAtLogin } from "./launchAtLogin.ts";

export class DesktopLaunchAtLogin extends Context.Service<
  DesktopLaunchAtLogin,
  {
    readonly state: Effect.Effect<DesktopLaunchAtLoginState>;
    readonly set: (input: DesktopLaunchAtLoginSetInput) => Effect.Effect<DesktopLaunchAtLoginState>;
    /** True when the OS launched this process as the login item and it should stay minimized. */
    readonly startedMinimized: Effect.Effect<boolean>;
  }
>()("@sparky/desktop/app/DesktopLaunchAtLogin") {}

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronApp = yield* ElectronApp.ElectronApp;
  const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
  const argv = yield* HostProcess.Arguments;
  // Linux has no login item here, and a dev build would register the Electron binary.
  const supported = environment.platform !== "linux" && !environment.isDevelopment;

  const saved: Effect.Effect<ClientSettings> = clientSettings.get.pipe(
    Effect.orElseSucceed(() => Option.none<ClientSettings>()),
    Effect.map(Option.getOrElse(() => DEFAULT_CLIENT_SETTINGS)),
  );

  const state = Effect.gen(function* () {
    if (!supported) return { supported, openAtLogin: false, startsMinimized: false };
    const login = yield* electronApp.getLoginItemSettings();
    const choice = readLaunchAtLogin(
      environment.platform,
      login,
      (yield* saved).launchAtLoginMinimized,
    );
    return { supported, ...choice };
  });

  const set = Effect.fn("desktop.launchAtLogin.set")(function* (
    input: DesktopLaunchAtLoginSetInput,
  ) {
    if (supported) {
      yield* electronApp.setLoginItemSettings(loginItemSettingsFor(input));
    }
    return yield* state;
  });

  const startedMinimized = Effect.gen(function* () {
    if (!supported) return false;
    const login = yield* electronApp.getLoginItemSettings();
    return launchedMinimized({
      platform: environment.platform,
      argv,
      wasOpenedAtLogin: login.wasOpenedAtLogin,
      saved: yield* saved,
    });
  });

  return DesktopLaunchAtLogin.of({ state, set, startedMinimized });
});

export const layer = Layer.effect(DesktopLaunchAtLogin, make);
