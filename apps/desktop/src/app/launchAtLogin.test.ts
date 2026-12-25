import { describe, expect, it } from "@effect/vitest";

import {
  START_HIDDEN_ARG,
  launchedMinimized,
  loginItemSettingsFor,
  readLaunchAtLogin,
} from "./launchAtLogin.ts";

function windowsLogin(overrides: Partial<Electron.LoginItemSettings>): Electron.LoginItemSettings {
  return {
    openAtLogin: false,
    executableWillLaunchAtLogin: false,
    wasOpenedAtLogin: false,
    status: "not-registered",
    launchItems: [],
    ...overrides,
  };
}

const launchItem = (args: string[]) => ({
  name: "Sparky",
  path: "C:/Sparky/Sparky.exe",
  args,
  scope: "user" as const,
  enabled: true,
});

describe("launch at login", () => {
  it("reads a Windows login item's minimized flag from its launch entry", () => {
    expect(
      readLaunchAtLogin(
        "win32",
        windowsLogin({
          executableWillLaunchAtLogin: true,
          launchItems: [launchItem([START_HIDDEN_ARG])],
        }),
        false,
      ),
    ).toEqual({ openAtLogin: true, startsMinimized: true });
    expect(
      readLaunchAtLogin(
        "win32",
        windowsLogin({ executableWillLaunchAtLogin: true, launchItems: [launchItem([])] }),
        true,
      ),
    ).toEqual({ openAtLogin: true, startsMinimized: false });
    expect(readLaunchAtLogin("win32", windowsLogin({}), true)).toEqual({
      openAtLogin: false,
      startsMinimized: false,
    });
  });

  it("starts minimized only for a login launch or the hidden argument", () => {
    const saved = { launchAtLogin: true, launchAtLoginMinimized: true };
    expect(
      launchedMinimized({
        platform: "win32",
        argv: ["Sparky.exe", START_HIDDEN_ARG],
        wasOpenedAtLogin: false,
        saved,
      }),
    ).toBe(true);
    expect(
      launchedMinimized({
        platform: "win32",
        argv: ["Sparky.exe"],
        wasOpenedAtLogin: false,
        saved,
      }),
    ).toBe(false);
    expect(launchedMinimized({ platform: "darwin", argv: [], wasOpenedAtLogin: true, saved })).toBe(
      true,
    );
    expect(
      launchedMinimized({ platform: "darwin", argv: [], wasOpenedAtLogin: false, saved }),
    ).toBe(false);
  });

  it("writes the hidden argument only when launch at login is on", () => {
    expect(loginItemSettingsFor({ openAtLogin: true, startsMinimized: true })).toEqual({
      openAtLogin: true,
      args: [START_HIDDEN_ARG],
    });
    expect(loginItemSettingsFor({ openAtLogin: false, startsMinimized: true })).toEqual({
      openAtLogin: false,
      args: [],
    });
  });
});
