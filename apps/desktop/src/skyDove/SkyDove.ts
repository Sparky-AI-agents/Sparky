// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- Owns a Node child and its reply deadlines at process callback boundaries outside Effect fibers.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

import { SKYDOVE_CUBE_SVG, SKYDOVE_FRAME_NAME } from "@sparky/contracts";
import type {
  SkyDoveCall,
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
import type {
  SkyDoveScreen,
  SkyDoveStartFailure,
  SkyDoveWorkerReply,
  SkyDoveWorkerRequest,
} from "./SkyDoveWorker.ts";

const REPLY_TIMEOUT_MS = 90_000;

const escapeHtml = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Plain blue text, typed once with the cube leading. Nothing repaints after it is written. */
const noteHtml = (text: string, big: boolean, centered: boolean) =>
  `<!doctype html><meta charset="utf-8"><title>SkyDove note</title><style>html,body{margin:0;background:transparent;overflow:hidden}p{margin:0;padding:8px;font:600 ${big ? 44 : 24}px/1.45 "Segoe UI Variable Display","Segoe UI",sans-serif;color:#1f6fff;white-space:pre-wrap;text-align:${centered ? "center" : "left"};text-shadow:0 0 6px #fff,0 0 2px #fff}svg{width:.62em;height:.62em;margin-left:.2em;fill:#1f6fff}</style><p><span id="t"></span>${SKYDOVE_CUBE_SVG}</p><template id="s">${escapeHtml(text)}</template><script>const s=[...document.getElementById("s").content.textContent],t=document.getElementById("t");let i=0;const timer=setInterval(()=>{t.textContent=s.slice(0,++i).join("");if(i>=s.length)clearInterval(timer)},Math.min(32,1800/s.length))</script>`;

const DRAW_MS = 12_000;
const MAX_INTERRUPTIONS = 5;
/** Checked before each resend, so a retry stays well inside the server's wait for the call. */
const CARRY_BUDGET_MS = 60_000;
const PATCH_WIDTH = 80;
const PATCH_HEIGHT = 40;
const PATCH_MEAN_GREY_DIFFERENCE = 12;

type Point = { readonly x: number; readonly y: number };
type Picture = SkyDoveWorkerReply["images"][number];

/** The point of the picture that a call acts on, when it acts on one. */
const pointOf = (call: SkyDoveCall): Point | undefined => {
  if (call.tool === "drag") return { x: call.x1, y: call.y1 };
  if (
    call.tool === "click" ||
    call.tool === "point_at" ||
    call.tool === "scroll" ||
    call.tool === "look_through"
  ) {
    return { x: call.x, y: call.y };
  }
  return undefined;
};

const grey = (pixels: Buffer, index: number) =>
  0.114 * pixels[index]! + 0.587 * pixels[index + 1]! + 0.299 * pixels[index + 2]!;

/** Whether the patch around a point looks the same in both pictures: a mean grey difference of 12 or less. */
function samePatch(before: Picture, after: Picture, at: Point): boolean {
  const first = Electron.nativeImage.createFromBuffer(Buffer.from(before.data, "base64"));
  const second = Electron.nativeImage.createFromBuffer(Buffer.from(after.data, "base64"));
  const size = first.getSize();
  const other = second.getSize();
  if (
    first.isEmpty() ||
    second.isEmpty() ||
    size.width !== other.width ||
    size.height !== other.height
  ) {
    return false;
  }
  const width = Math.min(PATCH_WIDTH, size.width);
  const height = Math.min(PATCH_HEIGHT, size.height);
  const rect = {
    x: Math.min(Math.max(Math.round(at.x - width / 2), 0), size.width - width),
    y: Math.min(Math.max(Math.round(at.y - height / 2), 0), size.height - height),
    width,
    height,
  };
  const a = first.crop(rect).toBitmap();
  const b = second.crop(rect).toBitmap();
  let difference = 0;
  for (let index = 0; index + 3 < a.length; index += 4) {
    difference += Math.abs(grey(a, index) - grey(b, index));
  }
  return difference / (a.length / 4) <= PATCH_MEAN_GREY_DIFFERENCE;
}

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
    spawned.on(
      "message",
      (message: "ready" | SkyDoveWorkerReply | SkyDoveCaretMessage | SkyDoveStartFailure) => {
        if (message === "ready") return started.resolve();
        if ("startFailure" in message) {
          if (child === spawned) kill(`Screen control could not start: ${message.startFailure}`);
          return;
        }
        if ("type" in message) return onCaret(message);
        pending.get(message.id)?.(message);
        pending.delete(message.id);
      },
    );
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
  const runFork = Effect.runForkWith(yield* Effect.context());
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
      void cube
        .loadURL(
          `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><style>body{margin:0;background:transparent}svg{display:block;width:18px;height:18px;fill:#1f6fff}</style>${SKYDOVE_CUBE_SVG}`)}`,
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
  let drawWindow: Electron.BrowserWindow | undefined;
  let drawTimer: ReturnType<typeof setTimeout> | undefined;
  // Counts the stops, so a retry of a call begun before one does nothing.
  let stopEpoch = 0;
  // The last picture the model was shown; its point actions refer to it.
  let lastPicture: Picture | undefined;

  const closeNote = () => {
    clearTimeout(noteTimer);
    if (noteWindow && !noteWindow.isDestroyed()) noteWindow.destroy();
    noteWindow = undefined;
  };

  const closeDrawing = () => {
    clearTimeout(drawTimer);
    if (drawWindow && !drawWindow.isDestroyed()) drawWindow.destroy();
    drawWindow = undefined;
  };

  const closeAll = () => {
    closeNote();
    closeDrawing();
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

  const showDrawing = (points: ReadonlyArray<Point>) => {
    closeDrawing();
    const { bounds } = Electron.screen.getPrimaryDisplay();
    const window = new Electron.BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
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
    drawWindow = window;
    window.setAlwaysOnTop(true, "screen-saver");
    window.setIgnoreMouseEvents(true);
    window.setContentProtection(true);
    const line = points
      .map((point) => {
        const dip = Electron.screen.screenToDipPoint(point);
        return `${dip.x - bounds.x},${dip.y - bounds.y}`;
      })
      .join(" ");
    const html = `<!doctype html><meta charset="utf-8"><title>SkyDove drawing</title><style>html,body{margin:0;background:transparent;overflow:hidden}svg{display:block}</style><svg xmlns="http://www.w3.org/2000/svg" width="${bounds.width}" height="${bounds.height}"><polyline points="${line}" fill="none" stroke="#1f6fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    void window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).then(
      () => {
        if (!window.isDestroyed()) window.showInactive();
      },
      () => undefined,
    );
    drawTimer = setTimeout(closeDrawing, DRAW_MS);
  };

  const halt = () => {
    stopEpoch++;
    worker.kill("Stopped.");
    closeAll();
    hideCube();
  };

  const setSession = (next: SkyDoveSession) => {
    session = next;
    host.skyDove.send({ type: "skyDoveSession", session: next });
    if (!next.open) halt();
  };

  /** Runs a point action. When the user's mouse or keyboard interrupts it, it goes on if the picture around its point is unchanged. */
  const carry = async (call: SkyDoveCall): Promise<SkyDoveWorkerReply> => {
    const epoch = stopEpoch;
    const began = performance.now();
    const point = pointOf(call);
    const baseline = lastPicture;
    let interruptions = 0;
    for (;;) {
      // A stop or a close since the call began ends it here, before the worker is started again.
      if (epoch !== stopEpoch || !session?.open) return failedReply("Stopped.");
      const reply = await worker.request(call);
      if (!reply.interrupted) return reply;
      const fresh = reply.images[0];
      const same =
        point !== undefined &&
        baseline !== undefined &&
        fresh !== undefined &&
        samePatch(baseline, fresh, point);
      if (
        same &&
        interruptions < MAX_INTERRUPTIONS &&
        performance.now() - began < CARRY_BUDGET_MS
      ) {
        interruptions++;
        continue;
      }
      return {
        id: 0,
        ok: false,
        text: "Not done: the user used the PC and the screen has changed. Look at this picture, then do it once more if it still fits.",
        images: reply.images,
      };
    }
  };

  /** Answers the calls the app does itself, and passes the rest to the screen worker. */
  const dispatch = async (call: SkyDoveCall): Promise<SkyDoveWorkerReply> => {
    if (call.tool === "clear_notes") {
      closeAll();
      return { id: 0, ok: true, text: "Cleared the notes.", images: [] };
    }
    if (call.tool === "pause_listening" || call.tool === "close") {
      const action = call.tool === "close" ? "close" : "pause";
      runFork(windows.dispatchSkyDoveAfterAnswer(action).pipe(Effect.ignoreCause));
      const text =
        action === "close" ? "Will close after your answer." : "Will pause after your answer.";
      return { id: 0, ok: true, text, images: [] };
    }
    return carry(call);
  };

  host.skyDove.onTool(({ requestId, call }) => {
    const answer = async () => {
      const reply = session?.open
        ? await dispatch(call)
        : failedReply("SkyDove is closed, so it cannot use the screen.");
      hideCube();
      if (reply.note) {
        placedNote = true;
        showNote(reply.note, reply.note);
      }
      if (reply.drawing) showDrawing(reply.drawing.points);
      // A look through a list ends back at the top, which its first picture shows.
      lastPicture = reply.images[0] ?? lastPicture;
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
      closeAll();
      placedNote = false;
      const reply = await worker.request({ tool: "task" });
      lastPicture = reply.images[0] ?? lastPicture;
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
        if (note === null) closeAll();
        else if (!placedNote) showNote(note);
      });
    }),
  });
});

export const layer = Layer.effect(DesktopSkyDove, make);
