/**
 * Game mode: records one play session so an agent can fix what felt wrong. The player plays a
 * preview tab, or a program window the app window captures. Everything stays in memory until the
 * player keeps it, so throwing a session away, closing the window or quitting leaves nothing.
 */
import {
  DesktopGameModeInputSchema,
  GAME_MODE_MARK_KEY,
  type DesktopGameModeEvent,
  type DesktopGameModeSaved,
  type DesktopGameModeStarted,
  type DesktopGameModeSummary,
  type DesktopGameModeTarget,
  type DesktopGameModeWindow,
} from "@sparky/contracts";
import * as Electron from "electron";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import { msg } from "gt-i18n";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { m } from "../i18n/messages.ts";
import { GAME_MODE_EVENT_CHANNEL } from "../ipc/channels.ts";
import { GAME_MODE_CHANNEL, GAME_MODE_INPUT_CHANNEL } from "../preview/GuestProtocol.ts";
import * as PreviewManager from "../preview/Manager.ts";
import { holdBackgroundThrottlingOff } from "../window/backgroundThrottling.ts";
import { makeGameSessionLog, type GameSessionLog } from "./sessionLog.ts";

const SESSION_LIMIT = "20 minutes";
const PICTURE_INTERVAL = "5 seconds";
const PICTURE_WIDTH = 640;
const PICTURE_QUALITY = 60;
const ERROR_PICTURE_GAP_MS = 2_000;
const INDICATOR_SIZE = { width: 360, height: 32 };

const isGameModeInput = Schema.is(DesktopGameModeInputSchema);

class GameModeError extends Schema.TaggedError<GameModeError>()("GameModeError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Game mode operation ${this.operation} failed.`;
  }
}

type PictureReason = "interval" | "mark" | "error";

interface Session {
  readonly log: GameSessionLog;
  readonly startedAt: number;
  endedAt: number | null;
  readonly scope: Scope.Closeable;
  /** The app window that started the session and reviews it. */
  readonly owner: Electron.WebContents;
  readonly guest: Electron.WebContents | null;
  /** Marks a moment, for both the shortcut and the recording bar. */
  readonly mark: () => void;
  privateField: boolean;
  /** Pictures asked of the app window and not yet delivered. */
  readonly requests: Map<number, { readonly atMs: number; readonly reason: PictureReason }>;
  savedDirectory: string | null;
  /** Detaches the app window listeners, which outlive capture while the session is reviewed. */
  readonly release: () => void;
}

export class GameMode extends Context.Service<
  GameMode,
  {
    readonly listWindows: () => Effect.Effect<ReadonlyArray<DesktopGameModeWindow>, GameModeError>;
    readonly start: (
      owner: Electron.WebContents,
      target: DesktopGameModeTarget,
    ) => Effect.Effect<DesktopGameModeStarted, PreviewManager.PreviewManagerError>;
    readonly mark: () => Effect.Effect<void>;
    readonly stop: () => Effect.Effect<DesktopGameModeSummary | null>;
    readonly setMicrophone: (on: boolean) => Effect.Effect<void>;
    readonly addSpeech: (atMs: number, text: string) => Effect.Effect<void>;
    readonly addPicture: (requestId: number, data: Uint8Array) => Effect.Effect<void>;
    readonly save: () => Effect.Effect<DesktopGameModeSaved | null, GameModeError>;
    readonly close: (keep: boolean) => Effect.Effect<void>;
  }
>()("@sparky/desktop/gameMode/GameMode") {}

/** A click-through strip above the player's program, which covers Sparky's own recording bar. */
const openIndicator = (shortcut: boolean) => {
  const area = Electron.screen.getPrimaryDisplay().workArea;
  const window = new Electron.BrowserWindow({
    ...INDICATOR_SIZE,
    x: area.x + Math.round((area.width - INDICATOR_SIZE.width) / 2),
    y: area.y + 8,
    frame: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    backgroundColor: "#171717",
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  window.setAlwaysOnTop(true, "screen-saver");
  window.setIgnoreMouseEvents(true);
  const text = shortcut
    ? m(msg("Sparky is recording · F8 marks a moment"))
    : m(msg("Sparky is recording"));
  const escaped = text.replace(/[&<>]/g, (char) => `&#${char.charCodeAt(0)};`);
  const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;height:100vh;display:flex;gap:8px;align-items:center;justify-content:center;font:12px system-ui;color:#fafafa;overflow:hidden"><span style="color:#ef4444">&#9679;</span><span dir="auto">${escaped}</span><span id="time">0:00</span><script>const start=Date.now();setInterval(()=>{const s=Math.floor((Date.now()-start)/1000);document.getElementById("time").textContent=Math.floor(s/60)+":"+String(s%60).padStart(2,"0")},1000)</script>`;
  void window
    .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    .then(() => window.showInactive())
    .catch(() => undefined);
  return window;
};

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const preview = yield* PreviewManager.PreviewManager;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const clock = yield* Clock.Clock;
  const lock = yield* Semaphore.make(1);
  // Electron callbacks and the session's own timers ask for an end here, outside the session scope.
  const endings = yield* Queue.unbounded<{
    readonly session: Session;
    readonly discard: boolean;
  }>();
  let current: Session | null = null;
  let windowNames: ReadonlyMap<string, string> = new Map();
  let nextRequestId = 0;

  const listWindows = Effect.fn("GameMode.listWindows")(function* () {
    const sources = yield* Effect.tryPromise({
      try: () =>
        Electron.desktopCapturer.getSources({
          types: ["window"],
          thumbnailSize: { width: 240, height: 135 },
        }),
      catch: (cause) => new GameModeError({ operation: "listWindows", cause }),
    });
    const own = new Set(
      Electron.BrowserWindow.getAllWindows().map((window) => window.getMediaSourceId()),
    );
    const windows = sources.filter(
      (source) => !own.has(source.id) && source.name && !source.thumbnail.isEmpty(),
    );
    windowNames = new Map(windows.map((source) => [source.id, source.name]));
    return windows.map((source) => ({
      id: source.id,
      name: source.name,
      thumbnail: source.thumbnail.toDataURL(),
    }));
  });

  const endCapture = Effect.fnUntraced(function* (session: Session) {
    if (session.endedAt !== null) return;
    const guest = session.guest;
    if (guest && !guest.isDestroyed()) {
      guest.send(GAME_MODE_CHANNEL, false);
      // Keys still held are reported as the guest stops.
      yield* Effect.sleep("100 millis");
    }
    session.endedAt = clock.currentTimeMillisUnsafe();
    yield* Scope.close(session.scope, Exit.void);
  });

  const summarize = (session: Session) =>
    session.log.summary((session.endedAt ?? session.startedAt) - session.startedAt);

  const dispose = Effect.fnUntraced(function* (keep: boolean) {
    const session = current;
    if (!session) return;
    yield* endCapture(session);
    current = null;
    session.release();
    if (keep || session.savedDirectory === null) return;
    yield* fileSystem
      .remove(session.savedDirectory, { recursive: true })
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("Could not delete a discarded game mode session.", { error }),
        ),
      );
  });

  const send = (owner: Electron.WebContents, event: DesktopGameModeEvent) => {
    if (!owner.isDestroyed()) owner.send(GAME_MODE_EVENT_CHANNEL, event);
  };

  const capture = Effect.fnUntraced(function* (session: Session, reason: PictureReason) {
    if (!session.log.wantsPicture(reason) || session.privateField) return;
    const atMs = clock.currentTimeMillisUnsafe() - session.startedAt;
    const guest = session.guest;
    if (!guest) {
      // The app window holds the program's video stream, so it takes the picture.
      nextRequestId += 1;
      session.requests.set(nextRequestId, { atMs, reason });
      send(session.owner, { type: "picture-wanted", requestId: nextRequestId });
      return;
    }
    const image = yield* Effect.tryPromise({
      try: () => guest.capturePage(),
      catch: (cause) => new GameModeError({ operation: "capture", cause }),
    }).pipe(Effect.timeout("1 second"));
    if (image.isEmpty() || session.privateField) return;
    const small =
      image.getSize().width > PICTURE_WIDTH
        ? image.resize({ width: PICTURE_WIDTH, quality: "good" })
        : image;
    session.log.picture(atMs, reason, small.toJPEG(PICTURE_QUALITY));
  });

  const start = Effect.fn("GameMode.start")(function* (
    owner: Electron.WebContents,
    target: DesktopGameModeTarget,
  ) {
    yield* dispose(false);
    const guest = target.kind === "tab" ? yield* preview.requireWebContents(target.tabId) : null;
    const scope = yield* Scope.make();
    const pictures = yield* Queue.unbounded<PictureReason>();
    const log = makeGameSessionLog(
      guest
        ? { kind: "tab", url: guest.getURL() }
        : {
            kind: "window",
            name: target.kind === "window" ? (windowNames.get(target.sourceId) ?? "") : "",
          },
    );
    const startedAt = clock.currentTimeMillisUnsafe();
    const at = () => clock.currentTimeMillisUnsafe() - startedAt;
    const discard = () => Queue.offerUnsafe(endings, { session, discard: true });
    const navigated = (
      details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>,
    ) => {
      // A reload of the app window loses the microphone and the review.
      if (details.isMainFrame && !details.isSameDocument) discard();
    };
    const mark = () => {
      send(owner, { type: "marked", marks: log.mark(at()) });
      Queue.offerUnsafe(pictures, "mark");
    };
    const session: Session = {
      log,
      startedAt,
      endedAt: null,
      scope,
      owner,
      guest,
      mark,
      privateField: false,
      requests: new Map(),
      savedDirectory: null,
      release: () => {
        if (owner.isDestroyed()) return;
        owner.off("destroyed", discard);
        owner.off("did-start-navigation", navigated);
      },
    };
    owner.on("destroyed", discard);
    owner.on("did-start-navigation", navigated);

    const shortcut = Electron.globalShortcut.register(GAME_MODE_MARK_KEY, mark);
    yield* Scope.addFinalizer(
      scope,
      Effect.sync(() => {
        if (shortcut) Electron.globalShortcut.unregister(GAME_MODE_MARK_KEY);
      }),
    );

    if (guest) {
      let lastErrorPictureAt = -ERROR_PICTURE_GAP_MS;
      const error = (message: string) => {
        const atMs = at();
        if (!log.error(atMs, message) || atMs - lastErrorPictureAt < ERROR_PICTURE_GAP_MS) return;
        lastErrorPictureAt = atMs;
        Queue.offerUnsafe(pictures, "error");
      };
      const consoleMessage = (
        details: Electron.Event<Electron.WebContentsConsoleMessageEventParams>,
      ) => {
        if (details.level !== "error") return;
        const file = details.sourceId.split(/[?#]/)[0]?.split("/").pop();
        error(file ? `${details.message} (${file}:${details.lineNumber})` : details.message);
      };
      const crashed = (_event: unknown, details: Electron.RenderProcessGoneDetails) => {
        error(`The page crashed (${details.reason}).`);
        // A dead page cannot be played; ending here releases the shortcut and the indicator.
        Queue.offerUnsafe(endings, { session, discard: false });
      };
      const pageChanged = (_event: unknown, url: string) => log.page(at(), url);
      const inPageChanged = (_event: unknown, url: string, isMainFrame: boolean) => {
        if (isMainFrame) log.page(at(), url);
      };
      // A new document has a fresh preload, which starts out idle.
      const arm = () => {
        session.privateField = false;
        guest.send(GAME_MODE_CHANNEL, true);
      };
      const unresponsive = () => log.note(at(), "the page stopped responding");
      const responsive = () => log.note(at(), "the page is responding again");
      // The tab closed, or its page was replaced. The player still reviews what was recorded.
      const gone = () => Queue.offerUnsafe(endings, { session, discard: false });
      const input = (_event: unknown, value: unknown) => {
        if (!isGameModeInput(value)) return;
        if (value.type === "private") session.privateField = value.active;
        else log.input(at(), value);
      };
      guest.on("console-message", consoleMessage);
      guest.on("render-process-gone", crashed);
      guest.on("did-navigate", pageChanged);
      guest.on("did-navigate-in-page", inPageChanged);
      guest.on("dom-ready", arm);
      guest.on("unresponsive", unresponsive);
      guest.on("responsive", responsive);
      guest.on("destroyed", gone);
      guest.ipc.on(GAME_MODE_INPUT_CHANNEL, input);
      yield* Scope.addFinalizer(
        scope,
        Effect.sync(() => {
          if (guest.isDestroyed()) return;
          guest.off("console-message", consoleMessage);
          guest.off("render-process-gone", crashed);
          guest.off("did-navigate", pageChanged);
          guest.off("did-navigate-in-page", inPageChanged);
          guest.off("dom-ready", arm);
          guest.off("unresponsive", unresponsive);
          guest.off("responsive", responsive);
          guest.off("destroyed", gone);
          guest.ipc.off(GAME_MODE_INPUT_CHANNEL, input);
        }),
      );
      arm();
    } else {
      // Sparky sits behind the program; its timers, video and microphone have to keep running.
      holdBackgroundThrottlingOff(owner, "game-mode", true);
      const indicator = openIndicator(shortcut);
      yield* Scope.addFinalizer(
        scope,
        Effect.sync(() => {
          if (!owner.isDestroyed()) holdBackgroundThrottlingOff(owner, "game-mode", false);
          if (!indicator.isDestroyed()) indicator.destroy();
        }),
      );
    }

    yield* Queue.take(pictures).pipe(
      Effect.flatMap((reason) =>
        // A hidden or busy page can fail to draw; the session goes on without that picture.
        capture(session, reason).pipe(Effect.ignore),
      ),
      Effect.forever,
      Effect.forkIn(scope),
    );
    yield* Queue.offer(pictures, "interval").pipe(
      Effect.andThen(Effect.sleep(PICTURE_INTERVAL)),
      Effect.forever,
      Effect.forkIn(scope),
    );
    yield* Effect.sleep(SESSION_LIMIT).pipe(
      Effect.andThen(Queue.offer(endings, { session, discard: false })),
      Effect.forkIn(scope),
    );
    current = session;
    return { startedAt, shortcut };
  });

  yield* Queue.take(endings).pipe(
    Effect.flatMap((ending) =>
      lock.withPermit(
        Effect.gen(function* () {
          const session = current;
          if (session !== ending.session) return;
          if (ending.discard) return yield* dispose(false);
          if (session.endedAt !== null) return;
          yield* endCapture(session);
          send(session.owner, { type: "ended" });
        }),
      ),
    ),
    Effect.forever,
    Effect.forkScoped,
  );

  yield* Effect.addFinalizer(() => lock.withPermit(dispose(false)));

  const save = Effect.fn("GameMode.save")(function* () {
    const session = current;
    if (!session || session.endedAt === null) return null;
    const durationMs = session.endedAt - session.startedAt;
    const { log, message, pictures, uploadPictures } = session.log.render(durationMs);
    const stamp = DateTime.formatIso(DateTime.makeUnsafe(session.startedAt))
      .slice(0, 19)
      .replaceAll(":", "-");
    const uuid = yield* random
      .uuidV4()
      .pipe(Effect.mapError((cause) => new GameModeError({ operation: "save.id", cause })));
    const directory =
      session.savedDirectory ??
      path.join(environment.browserArtifactsDir, "game-sessions", `${stamp}-${uuid.slice(0, 8)}`);
    session.savedDirectory = directory;
    yield* Effect.gen(function* () {
      const pictureDirectory = path.join(directory, "pictures");
      yield* fileSystem.makeDirectory(pictureDirectory, { recursive: true });
      yield* fileSystem.writeFileString(path.join(directory, "log.txt"), log);
      yield* Effect.forEach(
        pictures,
        (picture) => fileSystem.writeFile(path.join(pictureDirectory, picture.name), picture.data),
        { concurrency: 4, discard: true },
      );
    }).pipe(Effect.mapError((cause) => new GameModeError({ operation: "save.write", cause })));
    return { directory, message, log, pictures: uploadPictures };
  });

  return GameMode.of({
    listWindows,
    start: Effect.fn("GameMode.start")((owner, target) => lock.withPermit(start(owner, target))),
    mark: Effect.fn("GameMode.mark")(() =>
      Effect.sync(() => {
        if (current?.endedAt === null) current.mark();
      }),
    ),
    stop: Effect.fn("GameMode.stop")(() =>
      lock.withPermit(
        Effect.gen(function* () {
          const session = current;
          if (!session) return null;
          yield* endCapture(session);
          return summarize(session);
        }),
      ),
    ),
    setMicrophone: Effect.fn("GameMode.setMicrophone")((on: boolean) =>
      Effect.sync(() => {
        if (current?.endedAt !== null) return;
        current.log.note(
          clock.currentTimeMillisUnsafe() - current.startedAt,
          on ? "microphone on" : "microphone off",
        );
      }),
    ),
    // Transcripts of the last words arrive after capture has stopped.
    addSpeech: Effect.fn("GameMode.addSpeech")((atMs: number, text: string) =>
      Effect.sync(() => current?.log.speech(atMs, text)),
    ),
    addPicture: Effect.fn("GameMode.addPicture")((requestId: number, data: Uint8Array) =>
      Effect.sync(() => {
        const request = current?.requests.get(requestId);
        if (!current || !request) return;
        current.requests.delete(requestId);
        current.log.picture(request.atMs, request.reason, data);
      }),
    ),
    save: Effect.fn("GameMode.save")(() => lock.withPermit(save())),
    close: Effect.fn("GameMode.close")((keep: boolean) => lock.withPermit(dispose(keep))),
  });
});

export const layer = Layer.effect(GameMode, make);
