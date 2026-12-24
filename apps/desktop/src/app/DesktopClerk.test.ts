// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch-in-effect -- Hosted handoff test uses a real localhost listener without an OpenAI account.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodePathLayer from "@effect/platform-node/NodePath";
import * as HostProcess from "@sparky/shared/HostProcess";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterAll, beforeEach, vi } from "vite-plus/test";

const clerkStateDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "sparky-desktop-clerk-"));
afterAll(() => {
  NodeFS.rmSync(clerkStateDir, { recursive: true, force: true });
});

const { requestSingleInstanceLockMock } = vi.hoisted(() => ({
  requestSingleInstanceLockMock: vi.fn((_additionalData?: Record<string, unknown>) => true),
}));

import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopClerk from "./DesktopClerk.ts";
import * as DesktopWebLinks from "./DesktopWebLinks.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopPreReadyFileSystem from "./DesktopPreReadyFileSystem.ts";

const ignoreWebLinks = DesktopWebLinks.DesktopWebLinks.of({
  receive: () => Effect.void,
  setRendererReady: () => Effect.void,
});

const ignoreDialog = {
  showMessageBox: () => Effect.succeed({ response: 1, checkboxChecked: false }),
} as unknown as ElectronDialog.ElectronDialog["Service"];

const layerDesktopClerk = (
  isDevelopment = true,
  events: string[] = [],
  platform: NodeJS.Platform = "darwin",
  fileSystemLayer: Layer.Layer<FileSystem.FileSystem> = FileSystem.layerNoop({
    exists: () => Effect.succeed(false),
  }),
  shell: ElectronShell.ElectronShell["Service"] = {
    openExternal: () => Effect.succeed(true),
    openSystemSettings: () => Effect.succeed(false),
    copyText: () => Effect.void,
    showItemInFolder: () => Effect.void,
  },
  listeners = new Map<string, (...args: unknown[]) => void>(),
  stateDir = clerkStateDir,
  pathLayer = NodePathLayer.layerPosix,
) => {
  const branding = DesktopEnvironment.resolveDesktopAppBranding({
    isDevelopment,
    appVersion: "0.1.15",
  });
  const environment = DesktopEnvironment.DesktopEnvironment.of({
    stateDir,
    isDevelopment,
    appVersion: "0.1.15",
    branding,
    displayName: branding.displayName,
    appDataDirectory: "/tmp/app-data",
    platform,
  } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]);

  const electronApp = {
    setPath: (name: string, value: string) =>
      Effect.sync(() => {
        events.push(`setPath:${name}:${value}`);
      }),
    requestSingleInstanceLock: (additionalData?: Record<string, unknown>) =>
      Effect.sync(() => {
        events.push("requestSingleInstanceLock");
        return requestSingleInstanceLockMock(additionalData);
      }),
    quit: Effect.sync(() => {
      events.push("quit");
    }),
    whenReady: Effect.void,
    on: (name: string, listener: (...args: unknown[]) => void) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          events.push(`on:${name}`);
          listeners.set(name, listener);
        }),
        () =>
          Effect.sync(() => {
            listeners.delete(name);
          }),
      ).pipe(Effect.asVoid),
  } as unknown as ElectronApp.ElectronApp["Service"];

  return DesktopClerk.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        pathLayer,
        Layer.succeed(DesktopEnvironment.DesktopEnvironment, environment),
        Layer.succeed(ElectronApp.ElectronApp, electronApp),
        Layer.succeed(ElectronShell.ElectronShell, shell),
        fileSystemLayer,
      ),
    ),
  );
};

describe("DesktopClerk", () => {
  beforeEach(() => {
    requestSingleInstanceLockMock.mockReset().mockReturnValue(true);
  });

  it.each([
    {
      name: "packaged macOS",
      isDevelopment: false,
      platform: "darwin" as const,
      userData: "/tmp/app-data/sparky-v2",
    },
    {
      name: "packaged Windows",
      isDevelopment: false,
      platform: "win32" as const,
      userData: "/tmp/app-data/sparky-v2",
    },
    {
      name: "development",
      isDevelopment: true,
      platform: "win32" as const,
      userData: "/tmp/app-data/sparky-dev",
    },
  ])(
    "takes the single-instance lock before startup can yield to the event loop ($name)",
    ({ isDevelopment, platform, userData }) => {
      const events: string[] = [];
      // oxlint-disable-next-line sparky/no-manual-effect-runtime-in-tests -- The assertion IS that the layer builds synchronously; it.effect would mask a regression to async.
      Effect.runSync(
        Effect.scoped(
          Layer.build(
            layerDesktopClerk(isDevelopment, events, platform, DesktopPreReadyFileSystem.layer),
          ),
        ),
      );

      assert.deepEqual(events, [
        `setPath:userData:${userData}`,
        "requestSingleInstanceLock",
        "on:second-instance",
        "on:open-url",
      ]);
    },
  );

  it.effect.each(["before configure", "after configure"] as const)(
    "reveals the running window when a second instance launches %s",
    (entry) => {
      const quit = vi.fn();
      const listeners = new Map<string, (...args: unknown[]) => void>();
      const revealed = Promise.withResolvers<unknown>();
      const window = { id: 1 };
      const electronApp = {
        quit: Effect.sync(quit),
        on: (eventName: string, listener: (...args: unknown[]) => void) =>
          Effect.sync(() => {
            listeners.set(eventName, listener);
          }),
      } as unknown as ElectronApp.ElectronApp["Service"];
      const electronWindow = {
        currentMainOrFirst: Effect.succeedSome(window),
        reveal: (value: unknown) => Effect.sync(() => revealed.resolve(value)),
      } as unknown as ElectronWindow.ElectronWindow["Service"];

      return Effect.gen(function* () {
        const clerk = yield* DesktopClerk.DesktopClerk;
        if (entry === "before configure") listeners.get("second-instance")?.({}, ["sparky"]);
        yield* clerk.configure();

        assert.equal(quit.mock.calls.length, 0);
        if (entry === "after configure") listeners.get("second-instance")!({}, ["sparky"]);
        assert.strictEqual(yield* Effect.promise(() => revealed.promise), window);
      }).pipe(
        Effect.scoped,
        Effect.provide(layerDesktopClerk(true, [], "darwin", undefined, undefined, listeners)),
        Effect.provideService(ElectronApp.ElectronApp, electronApp),
        Effect.provideService(ElectronDialog.ElectronDialog, ignoreDialog),
        Effect.provideService(ElectronWindow.ElectronWindow, electronWindow),
        Effect.provideService(DesktopWebLinks.DesktopWebLinks, ignoreWebLinks),
      );
    },
  );

  it.effect("delivers each queued startup link once, before later links", () => {
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const received: string[] = [];
    const first = "sparky://new?prompt=first";
    const second = "sparky://threads/env-1/thread-1";
    const later = "sparky://new?prompt=later";
    const launchPrompt = "sparky://new?prompt=launch";
    const delivered = Promise.withResolvers<void>();
    const electronApp = {
      on: (name: string, listener: (...args: unknown[]) => void) =>
        Effect.sync(() => {
          listeners.set(name, listener);
        }),
    } as unknown as ElectronApp.ElectronApp["Service"];

    return Effect.gen(function* () {
      const clerk = yield* DesktopClerk.DesktopClerk;
      listeners.get("second-instance")?.({}, ["sparky", first]);
      listeners.get("second-instance")?.({}, ["sparky", second]);
      listeners.get("open-url")?.({ preventDefault: () => undefined }, launchPrompt);
      assert.deepEqual(received, []);

      yield* clerk.configure();
      listeners.get("second-instance")!({}, ["sparky", later]);
      yield* Effect.promise(() => delivered.promise);

      assert.deepEqual(received, [launchPrompt, first, second, later]);
    }).pipe(
      Effect.scoped,
      Effect.provide(layerDesktopClerk(true, [], "darwin", undefined, undefined, listeners)),
      Effect.provideService(ElectronApp.ElectronApp, electronApp),
      Effect.provideService(ElectronDialog.ElectronDialog, ignoreDialog),
      Effect.provideService(
        ElectronWindow.ElectronWindow,
        {} as ElectronWindow.ElectronWindow["Service"],
      ),
      Effect.provideService(
        DesktopWebLinks.DesktopWebLinks,
        DesktopWebLinks.DesktopWebLinks.of({
          receive: (url) =>
            Effect.sync(() => {
              received.push(url);
              if (url === later) delivered.resolve();
            }),
          setRendererReady: () => Effect.void,
        }),
      ),
    );
  });

  it.effect.each(["darwin"] as const)(
    "quits a second launch before initializing the application runtime on %s",
    (platform) =>
      Effect.gen(function* () {
        requestSingleInstanceLockMock.mockReturnValueOnce(false);
        const events: string[] = [];
        const runtime = layerDesktopClerk(false, events, platform).pipe(
          Layer.flatMap(() =>
            Layer.effectDiscard(
              Effect.sync(() => {
                events.push("initializeApplicationRuntime");
              }),
            ),
          ),
        );
        const exit = yield* Effect.exit(Effect.scoped(Layer.build(runtime)));

        assert.isTrue(Exit.hasInterrupts(exit));
        assert.deepEqual(events, [
          "setPath:userData:/tmp/app-data/sparky-v2",
          "requestSingleInstanceLock",
          "quit",
        ]);
      }),
  );

  it.effect("prompts to switch channels when another channel hits second-instance", () => {
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const mainWindow = { id: 1 };
    const relaunched = Promise.withResolvers<string>();
    const relaunch = vi.fn((_reason: string, execPath: string) =>
      Effect.sync(() => relaunched.resolve(execPath)),
    );
    const messages: Array<[Electron.MessageBoxOptions, unknown]> = [];
    const responses = [1, 0, 0];
    const errorShown = Promise.withResolvers<void>();
    const electronApp = {
      whenReady: Effect.void,
      on: (name: string, listener: (...args: unknown[]) => void) =>
        Effect.sync(() => void listeners.set(name, listener)),
    } as unknown as ElectronApp.ElectronApp["Service"];
    const electronDialog = {
      showMessageBox: (options: Electron.MessageBoxOptions, owner?: unknown) =>
        Effect.sync(() => {
          messages.push([options, owner]);
          return { response: responses.shift() ?? 1, checkboxChecked: false };
        }),
      showErrorBox: () => Effect.sync(() => errorShown.resolve()),
    } as unknown as ElectronDialog.ElectronDialog["Service"];
    const electronWindow = {
      currentMainOrFirst: Effect.succeedSome(mainWindow),
      reveal: () => Effect.void,
    } as unknown as ElectronWindow.ElectronWindow["Service"];
    const nightly = {
      stageLabel: "Nightly",
      execPath: NodePath.join(clerkStateDir, "Sparky (Nightly)"),
    };

    return Effect.gen(function* () {
      const clerk = yield* DesktopClerk.DesktopClerk;
      assert.deepEqual(requestSingleInstanceLockMock.mock.calls, [
        [{ stageLabel: "Beta", execPath: "/opt/Sparky-Beta.AppImage" }],
      ]);
      yield* clerk.configure({ relaunch });

      // App-scheme callbacks never trigger a channel-switch prompt.
      listeners.get("second-instance")!(
        {},
        ["nightly", "sparky://app/?__clerk_oauth_attempt=abc"],
        "/tmp",
        nightly,
      );
      yield* Effect.yieldNow;
      assert.equal(messages.length, 0);

      // Cancel keeps the running channel open.
      listeners.get("second-instance")!({}, ["nightly"], "/tmp", nightly);
      yield* Effect.yieldNow;
      assert.equal(relaunch.mock.calls.length, 0);

      // A missing launcher keeps this channel running and lets the user retry.
      listeners.get("second-instance")!({}, ["nightly"], "/tmp", nightly);
      yield* Effect.promise(() => errorShown.promise);
      yield* Effect.yieldNow;
      assert.equal(relaunch.mock.calls.length, 0);
      NodeFS.writeFileSync(nightly.execPath, "", { mode: 0o755 });

      // Confirm relaunches into the requested channel and keeps the guard set while shutting down.
      listeners.get("second-instance")!({}, ["nightly"], "/tmp", nightly);
      assert.equal(yield* Effect.promise(() => relaunched.promise), nightly.execPath);
      listeners.get("second-instance")!({}, ["nightly"], "/tmp", nightly);
      yield* Effect.yieldNow;
      assert.equal(messages.length, 3);
      const [prompt, owner] = messages[0]!;
      assert.deepInclude(prompt, { defaultId: 1, cancelId: 1 });
      assert.equal(owner, mainWindow);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerDesktopClerk(
          false,
          [],
          "linux",
          undefined,
          undefined,
          listeners,
          clerkStateDir,
          NodePathLayer.layer,
        ),
      ),
      Effect.provideService(HostProcess.Environment, { APPIMAGE: "/opt/Sparky-Beta.AppImage" }),
      Effect.provideService(ElectronApp.ElectronApp, electronApp),
      Effect.provideService(ElectronDialog.ElectronDialog, electronDialog),
      Effect.provideService(ElectronWindow.ElectronWindow, electronWindow),
      Effect.provideService(DesktopWebLinks.DesktopWebLinks, ignoreWebLinks),
    );
  });
});

it.effect(
  "provider auth deep links navigate and reveal the running desktop without handling other callbacks",
  () => {
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const revealed = Promise.withResolvers<void>();
    const loadURL = vi.fn(async (_url: string) => undefined);
    const window = { loadURL };
    const electronApp = {
      on: (name: string, listener: (...args: unknown[]) => void) =>
        Effect.sync(() => {
          listeners.set(name, listener);
        }),
    } as unknown as ElectronApp.ElectronApp["Service"];
    const electronWindow = {
      currentMainOrFirst: Effect.succeedSome(window),
      reveal: () => Effect.sync(() => revealed.resolve()),
    } as unknown as ElectronWindow.ElectronWindow["Service"];
    return Effect.gen(function* () {
      const clerk = yield* DesktopClerk.DesktopClerk;
      yield* clerk.configure();
      const event = { preventDefault: vi.fn() };
      listeners.get("open-url")!(event, "sparky-dev://app/auth/callback?code=clerk-code");
      listeners.get("open-url")!(event, "sparky://app/welcome");
      assert.equal(loadURL.mock.calls.length, 0);
      assert.equal(event.preventDefault.mock.calls.length, 0);
      listeners.get("second-instance")!({}, [
        "sparky",
        "sparky-dev://app/settings/providers?instanceId=work&code=never-forward",
      ]);
      yield* Effect.promise(() => revealed.promise);
      assert.deepEqual(loadURL.mock.calls, [
        ["sparky-dev://app/settings/providers?instanceId=work"],
      ]);
      listeners.get("open-url")!(event, "sparky-dev://app/welcome#agents:machine-id");
      assert.equal(event.preventDefault.mock.calls.length, 1);
    }).pipe(
      Effect.scoped,
      Effect.provide(layerDesktopClerk(true, [], "darwin", undefined, undefined, listeners)),
      Effect.provideService(ElectronApp.ElectronApp, electronApp),
      Effect.provideService(ElectronDialog.ElectronDialog, ignoreDialog),
      Effect.provideService(ElectronWindow.ElectronWindow, electronWindow),
      Effect.provideService(DesktopWebLinks.DesktopWebLinks, ignoreWebLinks),
    );
  },
);

it.effect("hands web and app links to the renderer and leaves other links alone", () =>
  Effect.gen(function* () {
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const electronApp = {
      whenReady: Effect.void,
      on: (name: string, listener: (...args: unknown[]) => void) =>
        Effect.sync(() => {
          listeners.set(name, listener);
        }),
    } as unknown as ElectronApp.ElectronApp["Service"];
    const received: Array<string> = [];
    const otherPrompt = "sparky://new?prompt=other";
    yield* Effect.gen(function* () {
      const clerk = yield* DesktopClerk.DesktopClerk;
      yield* clerk.configure();
      const open = (url: string) => {
        const event = { preventDefault: vi.fn() };
        listeners.get("open-url")!(event, url);
        return event.preventDefault.mock.calls.length;
      };
      assert.strictEqual(open("https://example.com/page"), 1);
      assert.strictEqual(open("http://localhost:3000/"), 1);
      assert.strictEqual(open("sparky://new?prompt=hi"), 1);
      assert.strictEqual(open("sparky://threads/env-1/thread-1"), 1);
      assert.strictEqual(open(otherPrompt), 1);
      assert.strictEqual(open("sparky://pair?pairingUrl=https%3A%2F%2Fvps.example.com"), 0);
      assert.strictEqual(open("mailto:hello@example.com"), 0);
      assert.strictEqual(open("sparky://somewhere-else"), 0);
      yield* Effect.yieldNow;
      assert.deepStrictEqual(received, [
        "https://example.com/page",
        "http://localhost:3000/",
        "sparky://new?prompt=hi",
        "sparky://threads/env-1/thread-1",
        otherPrompt,
      ]);
    }).pipe(
      Effect.provide(layerDesktopClerk(true, [], "darwin", undefined, undefined, listeners)),
      Effect.provideService(HostProcess.Arguments, ["sparky"]),
      Effect.provideService(ElectronApp.ElectronApp, electronApp),
      Effect.provideService(ElectronDialog.ElectronDialog, ignoreDialog),
      Effect.provideService(
        ElectronWindow.ElectronWindow,
        {} as ElectronWindow.ElectronWindow["Service"],
      ),
      Effect.provideService(
        DesktopWebLinks.DesktopWebLinks,
        DesktopWebLinks.DesktopWebLinks.of({
          receive: (url) => Effect.sync(() => void received.push(url)),
          setRendererReady: () => Effect.void,
        }),
      ),
    );
  }),
);
