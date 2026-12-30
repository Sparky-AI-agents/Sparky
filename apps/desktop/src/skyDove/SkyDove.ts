// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- Owns a Node child and its reply deadlines at process callback boundaries outside Effect fibers.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

import { SKYDOVE_FRAME_NAME } from "@sparky/contracts";
import type {
  SkyDoveImage,
  SkyDoveMenu,
  SkyDoveNote,
  SkyDoveSession,
  SkyDoveTaskContext,
} from "@sparky/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Layer from "effect/Layer";
import * as Electron from "electron";

import * as DesktopBrowserHost from "../preview/DesktopBrowserHost.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import type { SkyDoveScreen, SkyDoveWorkerReply, SkyDoveWorkerRequest } from "./SkyDoveWorker.ts";

const REPLY_TIMEOUT_MS = 90_000;

const escapeHtml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Plain blue text, typed once with the cube leading. Nothing repaints after it is written. */
const noteHtml = (text: string, big: boolean, centered: boolean) =>
  `<!doctype html><meta charset="utf-8"><title>SkyDove note</title><style>html,body{margin:0;background:transparent;overflow:hidden}p{margin:0;padding:8px;font:600 ${big ? 44 : 24}px/1.45 "Segoe UI Variable Display","Segoe UI",sans-serif;color:#1f6fff;white-space:pre-wrap;text-align:${centered ? "center" : "left"};text-shadow:0 0 6px #fff,0 0 2px #fff}svg{width:.62em;height:.62em;margin-left:.2em;fill:#1f6fff}</style><p><span id="t"></span><svg viewBox="0 0 24 24"><path d="M12 1 22 6.5 12 12 2 6.5Z"/><path d="M2 8.5 11 13.5V23L2 18Z" opacity=".8"/><path d="M22 8.5 13 13.5V23l9-5Z" opacity=".6"/></svg></p><template id="s">${escapeHtml(text)}</template><script>const s=[...document.getElementById("s").content.textContent],t=document.getElementById("t");let i=0;const timer=setInterval(()=>{t.textContent=s.slice(0,++i).join("");if(i>=s.length)clearInterval(timer)},Math.min(32,1800/s.length))</script>`;

function physicalScreens(): Array<SkyDoveScreen> {
  const primary = Electron.screen.getPrimaryDisplay().id;
  return Electron.screen
    .getAllDisplays()
    .sort((left, right) => Number(right.id === primary) - Number(left.id === primary))
    .map((display) => ({ bounds: Electron.screen.dipToScreenRect(null, display.bounds) }));
}

const toJpeg = (image: SkyDoveWorkerReply["images"][number]): SkyDoveImage => ({
  data: Electron.nativeImage
    .createFromBuffer(Buffer.from(image.data, "base64"))
    .toJPEG(85)
    .toString("base64"),
  mimeType: "image/jpeg",
  width: image.width,
  height: image.height,
});

const failedReply = (text: string): SkyDoveWorkerReply => ({
  id: 0,
  ok: false,
  text,
  images: [],
});

/** What the worker says while it types: where the caret is, or that typing is done. */
type SkyDoveCaretMessage = {
  readonly type: "caret";
  readonly x?: number;
  readonly y?: number;
  readonly height?: number;
  readonly done?: boolean;
};

function makeWorker(workerPath: string, onCaret: (message: SkyDoveCaretMessage) => void) {
  let child: NodeChildProcess.ChildProcess | undefined;
  let ready: Promise<void> = Promise.resolve();
  let nextId = 1;
  const pending = new Map<number, (reply: SkyDoveWorkerReply) => void>();

  const kill = (reason: string) => {
    child?.kill();
    child = undefined;
    for (const settle of pending.values()) settle(failedReply(reason));
    pending.clear();
  };

  const spawn = () => {
    const spawned = NodeChildProcess.fork(workerPath, [], {
      execPath: process.execPath,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      execArgv: [],
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    const started = Promise.withResolvers<void>();
    ready = started.promise;
    spawned.on("message", (message: "ready" | SkyDoveWorkerReply | SkyDoveCaretMessage) => {
      if (message === "ready") return started.resolve();
      if ("type" in message) return onCaret(message);
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    });
    const lost = () => {
      started.resolve();
      if (child === spawned) kill("Screen control stopped working. Try again.");
    };
    spawned.once("error", lost);
    spawned.once("exit", lost);
    return spawned;
  };

  const request = (call: SkyDoveWorkerRequest["call"]) =>
    new Promise<SkyDoveWorkerReply>((resolve) => {
      const target = (child ??= spawn());
      const id = nextId++;
      const deadline = setTimeout(() => kill("The screen action took too long."), REPLY_TIMEOUT_MS);
      pending.set(id, (reply) => {
        clearTimeout(deadline);
        resolve(reply);
      });
      void ready.then(() => {
        if (target !== child) return;
        const message: SkyDoveWorkerRequest = {
          id,
          call,
          screens: physicalScreens(),
          ownPids: Electron.app.getAppMetrics().map((metric) => metric.pid),
        };
        target.send(message);
      });
    });

  return { request, kill };
}

export class DesktopSkyDove extends Context.Service<
  DesktopSkyDove,
  {
    /** Opens, updates or closes the session whose thread may use the screen. */
    readonly setSession: (session: SkyDoveSession) => Effect.Effect<void>;
    /** Stops whatever is being done on the screen. */
    readonly halt: Effect.Effect<void>;
    /** The screenshot, windows and controls that go with a new task. */
    readonly capture: Effect.Effect<SkyDoveTaskContext>;
    readonly note: (note: SkyDoveNote | null) => Effect.Effect<void>;
    /** Shows the bar's menu; resolves with the chosen id, or null when it is dismissed. */
    readonly menu: (menu: SkyDoveMenu) => Effect.Effect<string | null>;
  }
>()("@sparky/desktop/skyDove/SkyDove/DesktopSkyDove") {}

const make = Effect.gen(function* () {
  const host = yield* DesktopBrowserHost.DesktopBrowserHost;
  const windows = yield* DesktopWindow.DesktopWindow;
  let cube: Electron.BrowserWindow | undefined;
  const hideCube = () => {
    if (cube && !cube.isDestroyed()) cube.destroy();
    cube = undefined;
  };
  // The cube sits at the text cursor while SkyDove types. It moves only when a key goes in, so nothing repaints.
  const moveCube = (caret: { readonly x: number; readonly y: number; readonly height: number }) => {
    const point = Electron.screen.screenToDipPoint({ x: caret.x, y: caret.y });
    const size = 18;
    const bounds = {
      x: Math.round(point.x + 4),
      y: Math.round(
        point.y +
          (caret.height / Electron.screen.getDisplayNearestPoint(point).scaleFactor - size) / 2,
      ),
      width: size,
      height: size,
    };
    if (!cube) {
      cube = new Electron.BrowserWindow({
        ...bounds,
        frame: false,
        transparent: true,
        hasShadow: false,
        resizable: false,
        movable: false,
        focusable: false,
        skipTaskbar: true,
        show: false,
        webPreferences: { sandbox: true, backgroundThrottling: false },
      });
      cube.setAlwaysOnTop(true, "screen-saver");
      cube.setIgnoreMouseEvents(true);
      cube.setContentProtection(true);
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="#1f6fff"><path d="M12 1 22 6.5 12 12 2 6.5Z"/><path d="M2 8.5 11 13.5V23L2 18Z" opacity=".8"/><path d="M22 8.5 13 13.5V23l9-5Z" opacity=".6"/></svg>';
      void cube
        .loadURL(
          `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><body style="margin:0;background:transparent">${svg}</body>`)}`,
        )
        .then(
          () => cube?.showInactive(),
          () => undefined,
        );
    }
    cube.setBounds(bounds);
  };
  const worker = makeWorker(NodePath.join(__dirname, "skyDove", "SkyDoveWorker.cjs"), (message) => {
    if (message.done) return hideCube();
    if (message.x !== undefined && message.y !== undefined && message.height !== undefined) {
      moveCube({ x: message.x, y: message.y, height: message.height });
    }
  });
  let session: SkyDoveSession | undefined;
  let noteWindow: Electron.BrowserWindow | undefined;
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  // A note the agent placed itself stays instead of its closing answer.
  let placedNote = false;

  const closeNote = () => {
    clearTimeout(noteTimer);
    if (noteWindow && !noteWindow.isDestroyed()) noteWindow.destroy();
    noteWindow = undefined;
  };

  const showNote = (note: SkyDoveNote, at?: { x: number; y: number }) => {
    closeNote();
    const point = at && Electron.screen.screenToDipPoint(at);
    const { workArea } = point
      ? Electron.screen.getDisplayNearestPoint(point)
      : Electron.screen.getPrimaryDisplay();
    const big = note.big === true;
    const width = Math.min(big ? 1_100 : 760, workArea.width);
    const height = Math.min(420, workArea.height);
    const window = new Electron.BrowserWindow({
      x: Math.round(
        point
          ? Math.min(point.x, workArea.x + workArea.width - width)
          : workArea.x + (workArea.width - width) / 2,
      ),
      y: Math.round(
        point
          ? Math.min(point.y, workArea.y + workArea.height - height)
          : workArea.y + (workArea.height - height) / 4,
      ),
      width,
      height,
      title: "SkyDove note",
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      show: false,
      webPreferences: { sandbox: true, backgroundThrottling: false },
    });
    noteWindow = window;
    window.setAlwaysOnTop(true, "screen-saver");
    window.setIgnoreMouseEvents(true);
    window.setContentProtection(true);
    const html = noteHtml(note.text, big, point === undefined);
    void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).then(
      () => {
        if (!window.isDestroyed()) window.showInactive();
      },
      () => undefined,
    );
    noteTimer = setTimeout(closeNote, Math.min(20_000, 6_000 + note.text.length * 80) + 1_800);
  };

  const halt = () => {
    worker.kill("Stopped.");
    closeNote();
    hideCube();
  };

  const setSession = (next: SkyDoveSession) => {
    session = next;
    host.skyDove.send({ type: "skyDoveSession", session: next });
    if (!next.open) halt();
  };

  host.skyDove.onTool(({ requestId, call }) => {
    const answer = async () => {
      const reply = session?.open
        ? await worker.request(call)
        : failedReply("SkyDove is closed, so it cannot use the screen.");
      hideCube();
      if (reply.note) {
        placedNote = true;
        showNote(reply.note, reply.note);
      }
      host.skyDove.send({
        type: "skyDoveResult",
        requestId,
        result: { ok: reply.ok, text: reply.text, images: reply.images.map(toJpeg) },
      });
    };
    void answer();
  });

  yield* Effect.addFinalizer(() => Effect.sync(halt));

  return DesktopSkyDove.of({
    setSession: Effect.fn("DesktopSkyDove.setSession")(function (next) {
      return Effect.sync(() => setSession(next));
    }),
    halt: Effect.sync(halt),
    capture: Effect.promise(async (): Promise<SkyDoveTaskContext> => {
      closeNote();
      placedNote = false;
      const reply = await worker.request({ tool: "task" });
      return { image: reply.images[0] ? toJpeg(reply.images[0]) : null, text: reply.text };
    }),
    menu: Effect.fn("DesktopSkyDove.menu")(function* (menu) {
      const bar = yield* windows.threadPopout(SKYDOVE_FRAME_NAME);
      return yield* Effect.promise(
        () =>
          new Promise<string | null>((resolve) => {
            let chosen: string | null = null;
            const template = menu.items.map((item): Electron.MenuItemConstructorOptions => ({
              id: item.id,
              label: item.label,
              // Electron has no "action" item: a plain item is "normal".
              type: item.kind === "action" ? "normal" : item.kind,
              checked: item.checked,
              click: () => {
                chosen = item.id;
              },
            }));
            Electron.Menu.buildFromTemplate(template).popup({
              ...(Option.isSome(bar) ? { window: bar.value } : {}),
              callback: () => resolve(chosen),
            });
          }),
      );
    }),
    note: Effect.fn("DesktopSkyDove.note")(function (note) {
      return Effect.sync(() => {
        if (note === null) closeNote();
        else if (!placedNote) showNote(note);
      });
    }),
  });
});

export const layer = Layer.effect(DesktopSkyDove, make);
