import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import { msg, part, plural } from "gt-i18n";

import * as Electron from "electron";

import * as DesktopWorkingAgents from "../backend/DesktopWorkingAgents.ts";
import * as DesktopAssets from "./DesktopAssets.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopObservability from "./DesktopObservability.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronPowerMonitor from "../electron/ElectronPowerMonitor.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import { m } from "../i18n/messages.ts";

export class DesktopQuitGuard extends Context.Service<
  DesktopQuitGuard,
  {
    /** True to quit now. Asks first when agents are working. */
    readonly confirmQuit: Effect.Effect<boolean>;
    /** True when closing the last window needs no question. */
    readonly mayCloseMainWindow: Effect.Effect<boolean>;
  }
>()("@sparky/desktop/app/DesktopQuitGuard") {}

const { logWarning: logQuitGuardWarning, logError: logQuitGuardError } =
  DesktopObservability.makeComponentLogger("desktop-quit-guard");

const KEEP_WORKING_POLL = Duration.seconds(3);
// Covers the gap between back-to-back runs and a server that is restarting.
const KEEP_WORKING_IDLE_LIMIT_MS = 30_000;

const agentsWorking = (count: number) =>
  m(
    msg`${plural(
      { count },
      {
        one: part`${{ count }} agent is working`,
        other: part`${{ count }} agents are working`,
      },
    )}`,
  );

const trayIcon = (
  icons: DesktopAssets.DesktopIconPaths,
  platform: NodeJS.Platform,
): string | Electron.NativeImage => {
  if (platform === "win32") {
    return Option.getOrElse(icons.ico, () => Electron.nativeImage.createEmpty());
  }
  const size = platform === "darwin" ? 18 : 22;
  return Option.match(icons.png, {
    onNone: () => Electron.nativeImage.createEmpty(),
    onSome: (path) =>
      Electron.nativeImage.createFromPath(path).resize({ width: size, height: size }),
  });
};

const make = Effect.gen(function* () {
  const agents = yield* DesktopWorkingAgents.DesktopWorkingAgents;
  const electronApp = yield* ElectronApp.ElectronApp;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  const powerMonitor = yield* ElectronPowerMonitor.ElectronPowerMonitor;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const assets = yield* DesktopAssets.DesktopAssets;
  const scope = yield* Scope.Scope;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());

  let quitWithoutAsking = false;
  let keeping = false;
  const hiddenWindows = new Set<Electron.BrowserWindow>();

  const systemShutdown = yield* Deferred.make<void>();
  yield* powerMonitor.onSimpleEvent("shutdown", () => {
    quitWithoutAsking = true;
    Deferred.doneUnsafe(systemShutdown, Effect.void);
  });

  const mayCloseMainWindow = Effect.gen(function* () {
    if (quitWithoutAsking) return true;
    const count = yield* agents.count;
    return Option.isSome(count) && count.value === 0;
  });

  const open = desktopWindow.activate.pipe(
    Effect.catchCause((cause) => logQuitGuardWarning("failed to open Sparky", { cause })),
  );

  const stopAndQuit = Effect.sync(() => {
    quitWithoutAsking = true;
  }).pipe(Effect.andThen(electronApp.quit));

  const hideWorkingWindows = Effect.sync(() => {
    for (const window of Electron.BrowserWindow.getAllWindows()) {
      if (!window.isVisible()) continue;
      hiddenWindows.add(window);
      if (environment.platform === "darwin" && window.isFullScreen()) {
        // Hiding a full screen window leaves a black space behind.
        window.once("leave-full-screen", () => window.hide());
        window.setFullScreen(false);
      } else {
        window.hide();
      }
    }
  });

  const keepWorking = Effect.fn("DesktopQuitGuard.keepWorking")(function* (initialCount: number) {
    const assetIcons = yield* assets.iconPaths;
    const tray = yield* Effect.acquireRelease(
      Effect.sync(() => new Electron.Tray(trayIcon(assetIcons, environment.platform))).pipe(
        Effect.catchCause((cause) =>
          logQuitGuardWarning("could not create the tray icon", { cause }).pipe(
            Effect.as(undefined),
          ),
        ),
      ),
      (created) => Effect.sync(() => created?.destroy()),
    );
    if (tray !== undefined && environment.platform !== "darwin") {
      tray.on("click", () => {
        runFork(open);
      });
    }
    let shownCount = initialCount;
    const showCount = (count: number) => {
      tray?.setToolTip(agentsWorking(count));
      if (environment.platform === "darwin") tray?.setTitle(String(count));
      tray?.setContextMenu(
        Electron.Menu.buildFromTemplate([
          { label: agentsWorking(count), enabled: false },
          { type: "separator" },
          { label: m(msg("Open Sparky")), click: () => void runFork(open) },
          { label: m(msg("Stop and quit")), click: () => void runFork(stopAndQuit) },
        ]),
      );
    };

    showCount(initialCount);

    let idleMs = 0;
    for (;;) {
      yield* Effect.sleep(KEEP_WORKING_POLL);
      const main = yield* electronWindow.main;
      if (Option.isSome(main) && main.value.isVisible()) {
        for (const window of hiddenWindows) {
          if (!window.isDestroyed() && !window.isVisible()) window.showInactive();
        }
        return;
      }
      const count = yield* agents.count;
      if (Option.isSome(count) && count.value > 0) {
        idleMs = 0;
        if (count.value !== shownCount) {
          shownCount = count.value;
          showCount(count.value);
        }
        continue;
      }
      idleMs += Duration.toMillis(KEEP_WORKING_POLL);
      if (idleMs >= KEEP_WORKING_IDLE_LIMIT_MS) {
        yield* stopAndQuit;
        return;
      }
    }
  });

  const startKeepWorking = Effect.fn("DesktopQuitGuard.startKeepWorking")(function* (
    count: number,
  ) {
    yield* hideWorkingWindows;
    if (keeping) return;
    keeping = true;
    yield* keepWorking(count).pipe(
      Effect.scoped,
      Effect.ensuring(
        Effect.sync(() => {
          keeping = false;
          hiddenWindows.clear();
        }),
      ),
      Effect.forkIn(scope),
    );
  });

  const confirmQuit = Effect.gen(function* () {
    if (quitWithoutAsking) return true;
    const count = yield* agents.count;
    if (Option.isNone(count) || count.value === 0) return true;

    yield* Effect.sync(() => {
      for (const window of Electron.BrowserWindow.getAllWindows()) {
        if (window.getOpacity() === 0) window.setOpacity(1);
      }
    });
    const main = yield* electronWindow.main;
    const owner = Option.isSome(main) && main.value.isVisible() ? main.value : undefined;
    const response = yield* electronDialog
      .showMessageBox(
        {
          type: "warning",
          message: m(msg("Do you want to keep your agents working or stop them?")),
          detail: `${agentsWorking(count.value)}\n${m(msg("If you keep them working, Sparky stays open in the background and quits when they finish."))}`,
          buttons: [m(msg("Keep working")), m(msg("Stop them")), m(msg("Cancel"))],
          defaultId: 0,
          cancelId: 2,
          noLink: true,
        },
        owner,
      )
      .pipe(
        // A question left open must not block a logout.
        Effect.raceFirst(Deferred.await(systemShutdown).pipe(Effect.as(undefined))),
        Effect.catch((cause) =>
          logQuitGuardError("failed to show the quit question", { cause }).pipe(
            Effect.as(undefined),
          ),
        ),
      );
    if (response === undefined || response.response === 1) return true;
    if (response.response === 0) {
      yield* startKeepWorking(count.value);
      return false;
    }
    const mainNow = yield* electronWindow.main;
    if (environment.platform !== "darwin" && !keeping && Option.isNone(mainNow)) {
      yield* open;
    }
    return false;
  });

  return DesktopQuitGuard.of({ confirmQuit, mayCloseMainWindow });
});

export const layer = Layer.effect(DesktopQuitGuard, make);
