// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- A desktop-only Node child outside any Effect runtime.
// Screen control runs in a Node-mode child, so a native crash or stall cannot take the app with it.
// Input, screenshots and windows come from Cua Driver (MIT, github.com/trycua/cua), embedded in-process.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { ClickButton } from "@trycua/cua-driver";
import type { Element } from "@crowecawcaw/xa11y";
import type { SkyDoveCall } from "@sparky/contracts";

export type SkyDoveScreen = {
  readonly bounds: { x: number; y: number; width: number; height: number };
};

export type SkyDoveWorkerRequest = {
  readonly id: number;
  readonly call: SkyDoveCall | { readonly tool: "task" };
  /** Physical pixels, primary display first. */
  readonly screens: ReadonlyArray<SkyDoveScreen>;
  /** Every process of Sparky, whose windows SkyDove never clicks or reads. */
  readonly ownPids: ReadonlyArray<number>;
};

/** Sent instead of "ready" when the screen control library cannot be loaded. */
export type SkyDoveStartFailure = { readonly startFailure: string };

type SkyDoveWorkerImage = { readonly data: string; readonly mimeType: string };

export type SkyDoveWorkerReply = {
  readonly id: number;
  readonly ok: boolean;
  readonly text: string;
  readonly images: ReadonlyArray<
    SkyDoveWorkerImage & { readonly width: number; readonly height: number }
  >;
  /** A note to draw, at a point of the last picture, in physical pixels. */
  readonly note?: {
    readonly x: number;
    readonly y: number;
    readonly text: string;
    readonly big: boolean;
  };
  /** A line to draw through points of the screen, in physical pixels. */
  readonly drawing?: {
    readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  };
  /** The user moved the mouse during a point action. The picture is fresh; SkyDove.ts judges it. */
  readonly interrupted?: true;
};

type Reply = Omit<SkyDoveWorkerReply, "id">;
type Rect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

const SESSION = "skydove";
const TYPE_SPEED = 40;
const TYPE_MAX_MS = 5_000;
const CLOSE_BUTTON = 20;
/** The driver names controls as Windows does ("ListItem", "Hyperlink"); compared in lower case. */
const kindOf = (role: string) => role.toLowerCase().replace(/[^a-z]/g, "");
const TOGGLE_ROLES = new Set(["checkbox", "radiobutton", "combobox", "slider"]);
const LIST_ROLES = new Set(["listitem", "hyperlink", "treeitem", "dataitem"]);
const CONTROL_ROLES = new Set([
  ...TOGGLE_ROLES,
  ...LIST_ROLES,
  "button",
  "splitbutton",
  "menuitem",
  "tabitem",
  "edit",
]);
/** Controls that take a click, not text, in xa11y's role names. */
const NO_TYPING = new Set([
  "button",
  "check_box",
  "link",
  "radio_button",
  "slider",
  "tab",
  "split_button",
]);
const XA11Y_TOGGLES = new Set(["check_box", "radio_button", "combo_box", "slider"]);
const SHELL_FOLDERS: Record<string, string> = {
  desktop: "shell:Desktop",
  documents: "shell:Personal",
  downloads: "shell:Downloads",
  music: "shell:My Music",
  pictures: "shell:My Pictures",
  videos: "shell:My Video",
};
const TERMINAL = /^(cmd|conhost|powershell|pwsh|windowsterminal)\b/i;
const INPUT_METHODS = new Set([
  "click",
  "drag",
  "scroll",
  "pressKey",
  "hotkey",
  "typeText",
  "moveCursor",
]);
/** Approvals and permission answers in Sparky are never SkyDove's to give. */
const APPROVAL = /\b(allow|approve|deny|decline|reject)\b/i;
const CLOSES_WINDOW = /^(alt\+f4|ctrl\+shift\+w|ctrl\+q|ctrl\+shift\+q)$/;
/** Idle this long counts as paused; a pause is waited for at most this long. */
const USER_PAUSE_MS = 600;
const USER_WAIT_MS = 10_000;
const GLIDE_MAX_MS = 150;
const USER_BUSY =
  "Not done: the user is using the PC. Call look, then do it once more if it still fits.";
/** Actions aimed at a point of the picture, which SkyDove.ts compares again after an interruption. */
const POINT_TOOLS = new Set(["click", "point_at", "scroll", "drag", "look_through"]);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const done = (text: string): Reply => ({ ok: true, text, images: [] });
const refused = (text: string): Reply => ({ ok: false, text, images: [] });
const words = (value: string) =>
  value
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const matches = (query: string, value: string) => {
  const haystack = value.toLowerCase();
  const needles = words(query);
  return needles.length > 0 && needles.every((needle) => haystack.includes(needle));
};
const inside = (rect: Rect, x: number, y: number) =>
  x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;

/** Width and height of a PNG or JPEG, read from its header. */
function pictureSize(data: string, mimeType: string): { width: number; height: number } {
  const bytes = Buffer.from(data, "base64");
  if (mimeType.includes("png"))
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  let at = 2;
  while (at + 9 < bytes.length) {
    const marker = bytes[at + 1];
    const length = bytes.readUInt16BE(at + 2);
    if (
      marker !== undefined &&
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    }
    at += 2 + length;
  }
  return { width: 0, height: 0 };
}

async function loadNative() {
  const imported = await import("koffi");
  const koffi = imported.default ?? imported;
  const user32 = koffi.load("user32.dll");
  koffi.struct("SkyDovePoint", { x: "int32", y: "int32" });
  koffi.struct("SkyDoveLastInput", { cbSize: "uint32", dwTime: "uint32" });
  koffi.struct("SkyDoveRect", { left: "int32", top: "int32", right: "int32", bottom: "int32" });
  koffi.struct("SkyDoveCaretInfo", {
    cbSize: "uint32",
    flags: "uint32",
    active: "intptr",
    focus: "intptr",
    capture: "intptr",
    menuOwner: "intptr",
    moveSize: "intptr",
    caret: "intptr",
    caretRect: "SkyDoveRect",
  });
  const guiThreadInfo = user32.func("__stdcall", "GetGUIThreadInfo", "int", [
    "uint32",
    koffi.inout(koffi.pointer("SkyDoveCaretInfo")),
  ]);
  const clientToScreen = user32.func("__stdcall", "ClientToScreen", "int", [
    "intptr",
    koffi.inout(koffi.pointer("SkyDovePoint")),
  ]);
  const lastInputInfo = user32.func("__stdcall", "GetLastInputInfo", "int", [
    koffi.inout(koffi.pointer("SkyDoveLastInput")),
  ]);
  const tickCount = koffi.load("kernel32.dll").func("__stdcall", "GetTickCount", "uint32", []);
  const windowFromPoint = user32.func("__stdcall", "WindowFromPoint", "intptr", ["SkyDovePoint"]);
  const getAncestor = user32.func("__stdcall", "GetAncestor", "intptr", ["intptr", "uint32"]);
  const sendMessage = user32.func("__stdcall", "SendMessageTimeoutW", "intptr", [
    "intptr",
    "uint32",
    "uintptr",
    "intptr",
    "uint32",
    "uint32",
    koffi.out(koffi.pointer("uintptr")),
  ]);
  const postMessage = user32.func("__stdcall", "PostMessageW", "int", [
    "intptr",
    "uint32",
    "uintptr",
    "intptr",
  ]);
  const foreground = user32.func("__stdcall", "SetForegroundWindow", "int", ["intptr"]);
  const getForeground = user32.func("__stdcall", "GetForegroundWindow", "intptr", []);
  const isIconic = user32.func("__stdcall", "IsIconic", "int", ["intptr"]);
  const isVisible = user32.func("__stdcall", "IsWindowVisible", "int", ["intptr"]);
  const keyEvent = user32.func("__stdcall", "keybd_event", "void", [
    "uint8",
    "uint8",
    "uint32",
    "uintptr",
  ]);
  const showWindow = user32.func("__stdcall", "ShowWindow", "int", ["intptr", "int"]);
  const cursorPos = user32.func("__stdcall", "GetCursorPos", "int", [
    koffi.inout(koffi.pointer("SkyDovePoint")),
  ]);
  const setCursorPos = user32.func("__stdcall", "SetCursorPos", "int", ["int32", "int32"]);
  const rootAt = (x: number, y: number) => getAncestor(windowFromPoint({ x, y }), 2);
  return {
    lastInput: (): number => {
      const info = { cbSize: 8, dwTime: 0 };
      lastInputInfo(info);
      return info.dwTime;
    },
    idleFor: (since: number): number => (tickCount() - since) >>> 0,
    /** WM_NCHITTEST answers HTCLOSE over a window's own close button. */
    closeBoxAt: (x: number, y: number): boolean => {
      const hit = [0];
      sendMessage(rootAt(x, y), 0x84, 0, (y << 16) | (x & 0xffff), 2, 500, hit);
      return Number(hit[0]) === CLOSE_BUTTON;
    },
    closeWindow: (handle: bigint) => postMessage(Number(handle), 0x0010, 0, 0) !== 0,
    /** The blinking line of the window in front, when it has a Win32 caret. Browsers and Electron apps do not. */
    caret: (): { x: number; y: number; height: number } | undefined => {
      const info = {
        cbSize: koffi.sizeof("SkyDoveCaretInfo"),
        flags: 0,
        active: 0,
        focus: 0,
        capture: 0,
        menuOwner: 0,
        moveSize: 0,
        caret: 0,
        caretRect: { left: 0, top: 0, right: 0, bottom: 0 },
      };
      if (
        guiThreadInfo(0, info) === 0 ||
        info.caret === 0 ||
        info.caretRect.bottom <= info.caretRect.top
      )
        return undefined;
      const point = { x: info.caretRect.right, y: info.caretRect.top };
      clientToScreen(info.caret, point);
      return { x: point.x, y: point.y, height: info.caretRect.bottom - info.caretRect.top };
    },
    front: (): bigint => BigInt(getForeground()),
    windowAt: (x: number, y: number): bigint => BigInt(rootAt(x, y)),
    minimized: (handle: bigint): boolean => isIconic(Number(handle)) !== 0,
    visible: (handle: bigint): boolean => isVisible(Number(handle)) !== 0,
    /** Windows lets only the program with the last input do this, so an unassigned key goes first. */
    activate: async (handle: bigint): Promise<boolean> => {
      if (isIconic(Number(handle)) !== 0) showWindow(Number(handle), 9);
      for (let attempt = 0; attempt < 3; attempt++) {
        if (foreground(Number(handle)) === 0) {
          keyEvent(0xe8, 0, 0, 0);
          keyEvent(0xe8, 0, 2, 0);
        }
        await sleep(100);
        if (BigInt(getForeground()) === handle) return true;
      }
      return false;
    },
    /** SW_MINIMIZE 6, SW_MAXIMIZE 3, SW_RESTORE 9. */
    setState: (handle: bigint, command: 3 | 6 | 9) => showWindow(Number(handle), command) !== 0,
    /** The real pointer, in screen pixels. */
    cursor: (): { x: number; y: number } => {
      const point = { x: 0, y: 0 };
      cursorPos(point);
      return point;
    },
    placeCursor: (x: number, y: number) => {
      setCursorPos(x, y);
    },
  };
}

async function start() {
  process.env.CUA_DRIVER_RS_TELEMETRY_ENABLED = "false";
  process.env.CUA_TELEMETRY_ENABLED = "false";
  const native = await loadNative();
  const cua = await import("@trycua/cua-driver");
  const driver = cua.CuaDriver.create(undefined);
  await driver.startSession(cua.StartSessionInput.new({ session: SESSION }));
  await driver.setAgentCursorEnabled({ session: SESSION, enabled: false });
  // Our own input moves the last-input clock too: refresh it after each send, so only the user's counts.
  const hands = new Proxy(driver, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      if (typeof key !== "string" || !INPUT_METHODS.has(key) || typeof value !== "function")
        return value;
      return async (...args: unknown[]) => {
        const result: unknown = await Reflect.apply(value, target, args);
        await sleep(15);
        markSeen();
        return result;
      };
    },
  });
  const primary = { displayId: "primary" };

  let context: Pick<SkyDoveWorkerRequest, "screens" | "ownPids"> = { screens: [], ownPids: [] };
  let seenInput = native.lastInput();
  /** The window that had the keyboard then, so a switch by the user is noticed. */
  let seenFront = native.front();
  const markSeen = () => {
    seenInput = native.lastInput();
    seenFront = native.front();
  };
  let task = 0;
  let askedToCloseSparky: { task: number; at: number } | undefined;

  const picture = async () => {
    const shot = await driver.getDesktopState(
      cua.GetDesktopStateInput.new({ session: SESSION, maxImageDimension: 1600 }),
    );
    const image = shot.images[0];
    if (!image) throw new Error("The screen could not be captured.");
    const size = pictureSize(image.dataBase64, image.mimeType);
    const screen = context.screens[0]?.bounds ?? {
      x: 0,
      y: 0,
      width: size.width,
      height: size.height,
    };
    return {
      image: { data: image.dataBase64, mimeType: image.mimeType, ...size },
      screen,
      scale: screen.width / (size.width || screen.width),
    };
  };

  /** SkyDove's own bar and its notes, the only Sparky windows it leaves out. */
  const isOwnBar = (win: { pid?: number; title: string }) =>
    context.ownPids.includes(win.pid ?? -1) &&
    (win.title === "SkyDove" || win.title === "SkyDove note");
  const isSparky = (win: { pid?: number }) => context.ownPids.includes(win.pid ?? -1);

  /** Refuses clicks on Sparky's approvals and its settings toggles, wherever they are. */
  const sparkyControlRefusal = (control: { role: string; name: string }) =>
    (control.role === "button" && APPROVAL.test(control.name)) || TOGGLE_ROLES.has(control.role)
      ? refused("Not clicked: Sparky's approvals and settings are the user's to change. Ask them.")
      : undefined;

  /** Open windows, the front one first. Minimized ones only when they are looked for by name. */
  const windows = async (withMinimized = false) => {
    const listed = await driver.listWindows({ onScreenOnly: !withMinimized });
    return listed.windows
      .filter((win) => !isOwnBar(win) && win.title.trim() !== "" && native.visible(win.windowId))
      .filter((win) =>
        native.minimized(win.windowId)
          ? withMinimized
          : win.bounds.width >= 100 && win.bounds.height >= 50,
      )
      .sort((left, right) => Number(right.zIndex ?? 0n) - Number(left.zIndex ?? 0n));
  };

  /** The window that has the keyboard: another program's overlay can lie on top of it. */
  const front = async () => {
    const open = await windows();
    const active = native.front();
    return open.find((win) => win.windowId === active) ?? open[0];
  };

  const activate = async (win: { windowId: bigint; title: string }): Promise<Reply> => {
    const shown = await native.activate(win.windowId);
    markSeen();
    return shown
      ? done(`Switched to ${win.title}.`)
      : refused(`Windows did not bring ${win.title} to the front. Look.`);
  };

  /** Controls of one window, with the picture point of their middle, in picture pixels. */
  const controlsOf = async (
    win: { pid?: number; windowId: bigint },
    scale: number,
    screen: Rect,
  ) => {
    const state = await driver.getWindowState({
      pid: win.pid ?? 0,
      windowId: win.windowId,
      includeScreenshot: false,
      maxElements: 600,
    });
    return (state.elements ?? []).flatMap((element) => {
      const frame = element.frame;
      const name = (element.label ?? element.value ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
      if (!frame || !name || !CONTROL_ROLES.has(kindOf(element.role))) return [];
      const x = frame.x + frame.w / 2;
      const y = frame.y + frame.h / 2;
      if (!inside(screen, x, y)) return [];
      return [
        {
          role: kindOf(element.role),
          name,
          x: Math.round((x - screen.x) / scale),
          y: Math.round((y - screen.y) / scale),
          frame,
          element,
        },
      ];
    });
  };

  const describe = (
    controls: ReadonlyArray<{ role: string; name: string; x: number; y: number }>,
  ) => controls.map((c) => `${c.x},${c.y} ${c.role} "${c.name}"`).join("\n");

  /** Converts a point of the last picture to a screen point. */
  const toScreen = (x: number, y: number): [number, number] => {
    const screen = context.screens[0]?.bounds ?? { x: 0, y: 0, width: 0, height: 0 };
    const scale = lastScale || 1;
    return [Math.round(screen.x + x * scale), Math.round(screen.y + y * scale)];
  };
  let lastScale = 1;
  const remember = (look: { screen: Rect; scale: number }) => {
    lastScale = look.scale;
    markSeen();
  };

  /** The user moved the mouse or typed since SkyDove last looked or acted. */
  const userMoved = () => native.lastInput() !== seenInput;

  /** Waits until the user has paused; false when they did not pause in time. */
  const waitForUserPause = async (): Promise<boolean> => {
    const until = performance.now() + USER_WAIT_MS;
    while (performance.now() < until) {
      if (native.idleFor(native.lastInput()) >= USER_PAUSE_MS) return true;
      await sleep(100);
    }
    return false;
  };

  /** The user moved during a point action: once they pause, a fresh picture goes back to be judged. */
  const pausedAtPoint = async (): Promise<Reply> => {
    if (!(await waitForUserPause())) return refused(USER_BUSY);
    const look = await picture();
    remember(look);
    return {
      ok: false,
      interrupted: true,
      text: "The user used the mouse or keyboard.",
      images: [look.image],
    };
  };

  /**
   * Moves the real pointer with an ease-out. False when the user moved the mouse meanwhile: the pointer
   * is then not where it was put, which holds whether or not Windows counts our own moves as input.
   */
  const glideTo = async (x: number, y: number): Promise<boolean> => {
    if (userMoved()) return false;
    const from = native.cursor();
    const distance = Math.hypot(x - from.x, y - from.y);
    if (distance < 2) return true;
    const duration = Math.min(GLIDE_MAX_MS, 50 + distance / 20);
    const began = performance.now();
    let placed = from;
    for (let part = 0; part < 1;) {
      await sleep(8);
      const now = native.cursor();
      if (Math.hypot(now.x - placed.x, now.y - placed.y) > 4) return false;
      part = Math.min(1, (performance.now() - began) / duration);
      const eased = 1 - (1 - part) ** 3;
      placed = {
        x: Math.round(from.x + (x - from.x) * eased),
        y: Math.round(from.y + (y - from.y) * eased),
      };
      native.placeCursor(placed.x, placed.y);
    }
    markSeen();
    return true;
  };

  /** Before keys go in: waits out the user, then says why not when the keyboard is in another window. */
  const keyboardRefusal = async (): Promise<Reply | undefined> => {
    if (!userMoved()) return undefined;
    const expected = seenFront;
    if (!(await waitForUserPause())) return refused(USER_BUSY);
    if (native.front() !== expected) {
      return refused("Not done: the user switched to another window. Look, then go on from there.");
    }
    markSeen();
    return undefined;
  };

  /** The refusal for a click on Sparky's approvals or settings, if the point is on one. */
  const sparkyRefusalAt = async (sx: number, sy: number) => {
    const win = (await windows()).find((entry) => entry.windowId === native.windowAt(sx, sy));
    if (!win || !isSparky(win)) return undefined;
    const controls = await controlsOf(win, 1, win.bounds);
    const hit = controls.find(
      (control) =>
        control.frame !== undefined &&
        sx >= control.frame.x &&
        sx < control.frame.x + control.frame.w &&
        sy >= control.frame.y &&
        sy < control.frame.y + control.frame.h,
    );
    return hit ? sparkyControlRefusal(hit) : undefined;
  };

  const clickAt = async (
    x: number,
    y: number,
    button: ClickButton = cua.ClickButton.Left,
    count = 1,
  ): Promise<Reply> => {
    const [sx, sy] = toScreen(x, y);
    if (native.closeBoxAt(sx, sy)) {
      return refused("Not clicked: that X closes the whole window. Use close_window or close_tab.");
    }
    const refusal = await sparkyRefusalAt(sx, sy);
    if (refusal) return refusal;
    if (!(await glideTo(sx, sy))) return pausedAtPoint();
    await hands.click({
      target: cua.ActionTarget.Desktop.new(primary),
      position: cua.ClickPosition.Coordinates.new({ x: sx, y: sy }),
      deliveryMode: cua.InputDeliveryMode.Foreground,
      button,
      count: Math.min(Math.max(count, 1), 3),
    });
    return done("Clicked.");
  };

  const findWindow = async (name: string) => {
    const all = await windows(true);
    const found = all.filter((win) => matches(name, `${win.title} ${win.appName}`));
    const exact = found.find((win) => win.title.toLowerCase() === name.toLowerCase());
    const win = exact ?? found[0];
    if (!win)
      throw new Error(
        `No window matches "${name}". Open: ${all.map((entry) => entry.title).join("; ")}`,
      );
    return { win, found, exact: exact !== undefined, all };
  };

  const closeWindows = async (name: string, all: boolean): Promise<Reply> => {
    const list = await windows(true);
    const found = list.filter((win) => matches(name, `${win.title} ${win.appName}`));
    const exact = found.filter((win) => win.title.toLowerCase() === name.toLowerCase());
    const targets = all ? found.filter((win) => !TERMINAL.test(win.appName)) : exact;
    if (!all && targets.length === 0 && found.length === 1) targets.push(found[0]!);
    if (targets.length === 0) {
      return refused(
        `Name one window by its whole title. Open: ${(found.length > 0 ? found : list).map((win) => win.title).join("; ")}`,
      );
    }
    if (targets.some((win) => context.ownPids.includes(win.pid ?? -1))) {
      const asked = askedToCloseSparky;
      if (!asked || asked.task >= task || performance.now() - asked.at > 180_000) {
        askedToCloseSparky = { task, at: performance.now() };
        return refused(
          "Not closed: that is Sparky itself. Ask in your final answer whether they really want to close it, and wait for their reply.",
        );
      }
    }
    for (const win of targets) native.closeWindow(BigInt(win.windowId));
    await sleep(600);
    const left = (await windows()).filter((win) =>
      targets.some((target) => target.windowId === win.windowId),
    );
    return left.length === 0
      ? done(`Closed ${targets.map((win) => win.title).join("; ")}.`)
      : refused(
          `Still open, perhaps asking to save: ${left.map((win) => win.title).join("; ")}. Look.`,
        );
  };

  const closeTab = async (name: string): Promise<Reply> => {
    const found: Array<{
      tab: { label?: string; frame?: { x: number; y: number; w: number; h: number } };
      win: { windowId: bigint; pid?: number; title: string };
      siblings: number;
    }> = [];
    for (const win of await windows()) {
      const state = await driver.getWindowState({
        pid: win.pid ?? 0,
        windowId: win.windowId,
        includeScreenshot: false,
        maxElements: 600,
      });
      const tabs = (state.elements ?? []).filter(
        (element) => kindOf(element.role) === "tabitem" && element.label,
      );
      for (const tab of tabs)
        if (matches(name, tab.label ?? "")) found.push({ tab, win, siblings: tabs.length });
    }
    if (found.length !== 1) {
      return refused(
        found.length === 0
          ? `No tab matches "${name}".`
          : `Several tabs match: ${found.map((entry) => entry.tab.label).join("; ")}`,
      );
    }
    const { tab, win, siblings } = found[0]!;
    if (siblings < 2) return refused("Not closed: it is the only tab, so the window would close.");
    if (!tab.frame) return refused("That tab is not on screen.");
    const shown = await activate(win);
    if (!shown.ok) return shown;
    const x = tab.frame.x + tab.frame.w / 2;
    const y = tab.frame.y + tab.frame.h / 2;
    await hands.click({
      target: cua.ActionTarget.Desktop.new(primary),
      position: cua.ClickPosition.Coordinates.new({ x: Math.round(x), y: Math.round(y) }),
      deliveryMode: cua.InputDeliveryMode.Foreground,
      button: cua.ClickButton.Middle,
      count: 1,
    });
    await sleep(500);
    return done(`Closed the tab ${tab.label}.`);
  };

  const launch = (target: string) => {
    NodeChildProcess.spawn("explorer.exe", [target], { stdio: "ignore", detached: true }).unref();
  };
  const startApps = () =>
    new Promise<Array<{ Name: string; AppID: string }>>((resolve, reject) => {
      NodeChildProcess.execFile(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", "Get-StartApps | ConvertTo-Json -Compress"],
        { windowsHide: true, timeout: 15_000, maxBuffer: 4_000_000 },
        (error, stdout) => (error ? reject(error) : resolve([JSON.parse(stdout)].flat())),
      );
    });

  const openProgram = async (name: string, newWindow: boolean): Promise<Reply> => {
    if (/^https:\/\/\S+$/i.test(name)) {
      launch(name);
      return done("Opened in the browser.");
    }
    if (!newWindow) {
      const open = (await windows(true)).find((win) =>
        matches(name, `${win.title} ${win.appName}`),
      );
      if (open) return activate(open);
    }
    const query = name.toLowerCase();
    const apps = await startApps();
    const app =
      apps.find((entry) => entry.Name.toLowerCase() === query) ??
      apps.find((entry) => entry.Name.toLowerCase().startsWith(query)) ??
      apps.find((entry) => entry.Name.toLowerCase().includes(query));
    if (!app) return refused(`No program called "${name}" in the Start menu.`);
    launch(`shell:AppsFolder\\${app.AppID}`);
    return done(`Opening ${app.Name}.`);
  };

  const openFolder = async (name: string): Promise<Reply> => {
    const known = SHELL_FOLDERS[name.toLowerCase()];
    if (!known) {
      // Explorer runs what it is given, so only an existing folder is passed on.
      const folder = await NodeFSP.stat(name).catch(() => undefined);
      if (!NodePath.isAbsolute(name) || !folder?.isDirectory())
        return refused(`"${name}" is not a folder. Give its full path.`);
    }
    launch(known ?? name);
    return done("Opened.");
  };

  const press = async (keys: string): Promise<Reply> => {
    const normalized = keys.toLowerCase().replace(/\s+/g, "");
    if (CLOSES_WINDOW.test(normalized))
      return refused("Not pressed: that closes a whole window. Use close_window.");
    const refusal = await keyboardRefusal();
    if (refusal) return refusal;
    const parts = normalized.split("+");
    if (parts.length === 1) await hands.pressKey({ session: SESSION, key: parts[0]! });
    else await hands.hotkey({ keys: parts, session: SESSION });
    return done("Pressed.");
  };

  /**
   * The role of the control that has the keyboard, in xa11y's names. It walks the foreground app's
   * controls for a moment, and gives up quietly where accessibility is not available.
   */
  const focusedRole = async (): Promise<string | undefined> => {
    const xa11y = await import("@crowecawcaw/xa11y");
    const app = await xa11y.App.foreground({ timeout: 0 }).catch(() => undefined);
    if (app === undefined) return undefined;
    const queue: Element[] = await app.windows().catch(() => []);
    const until = performance.now() + 400;
    for (let index = 0; index < queue.length && performance.now() < until; index++) {
      const element = queue[index]!;
      if (element.focused) return element.role;
      queue.push(...(await element.children().catch(() => [])));
    }
    return undefined;
  };

  /** Types like on a keyboard: about 40 characters a second, faster when it would take over 5 seconds. */
  const typeText = async (text: string, replace: boolean): Promise<Reply> => {
    const refusal = await keyboardRefusal();
    if (refusal) return refusal;
    const win = await front();
    const role = await focusedRole();
    if (
      role !== undefined &&
      (NO_TYPING.has(role) || (win !== undefined && isSparky(win) && XA11Y_TOGGLES.has(role)))
    ) {
      return refused("Not typed: the cursor is not in a text box. Click the box first.");
    }
    if (replace) await hands.hotkey({ keys: ["ctrl", "a"], session: SESSION });
    const size = Math.max(1, Math.ceil(text.length / (TYPE_SPEED * (TYPE_MAX_MS / 1000))));
    const pieces = Array.from({ length: Math.ceil(text.length / size) }, (_, index) =>
      text.slice(index * size, index * size + size),
    );
    // Each piece is typed once: after a pause the loop goes on with the next piece, never from the start.
    for (const [index, piece] of pieces.entries()) {
      if (userMoved()) {
        const stopped = await keyboardRefusal();
        if (stopped || (await focusedRole()) !== role) {
          process.send?.({ type: "caret", done: true });
          const typed = text.slice(0, index * size);
          return refused(
            `Stopped after ${typed.length} of ${text.length} characters${typed ? `, at "${typed.slice(-30)}"` : ""}: the user is using the PC. Look, then type only the rest.`,
          );
        }
      }
      await hands.typeText({ text: piece, session: SESSION });
      const caret = native.caret();
      if (caret) process.send?.({ type: "caret", ...caret });
      await sleep(Math.round(1000 / TYPE_SPEED));
    }
    process.send?.({ type: "caret", done: true });
    markSeen();
    return done("Typed.");
  };

  const lookThrough = async (x: number, y: number, pages: number): Promise<Reply> => {
    const [sx, sy] = toScreen(x, y);
    await hands.scroll({
      x: sx,
      y: sy,
      direction: cua.ScrollDirection.Up,
      by: cua.ScrollBy.Line,
      amount: 60n,
      deliveryMode: cua.InputDeliveryMode.Foreground,
      target: cua.ActionTarget.Desktop.new(primary),
    });
    await sleep(500);
    const names = new Set<string>();
    const pictures: Array<{ data: string; mimeType: string; width: number; height: number }> = [];
    let previous = "";
    let screens = 0;
    for (; screens < Math.min(Math.max(pages, 1), 25); screens++) {
      const look = await picture();
      const win = await front();
      const before = names.size;
      if (win)
        for (const control of await controlsOf(win, look.scale, look.screen))
          if (LIST_ROLES.has(control.role)) names.add(control.name);
      // A page that adds no new name is the end, so a clock or a video cannot keep it going.
      if (screens > 0 && names.size === before) break;
      const hash = NodeCrypto.createHash("sha1").update(look.image.data).digest("hex");
      if (hash === previous) break;
      previous = hash;
      if (pictures.length < 6) pictures.push(look.image);
      await hands.scroll({
        x: sx,
        y: sy,
        direction: cua.ScrollDirection.Down,
        by: cua.ScrollBy.Line,
        amount: 5n,
        deliveryMode: cua.InputDeliveryMode.Foreground,
        target: cua.ActionTarget.Desktop.new(primary),
      });
      await sleep(600);
    }
    await hands.scroll({
      x: sx,
      y: sy,
      direction: cua.ScrollDirection.Up,
      by: cua.ScrollBy.Line,
      amount: 60n,
      deliveryMode: cua.InputDeliveryMode.Foreground,
      target: cua.ActionTarget.Desktop.new(primary),
    });
    return {
      ok: true,
      text: `Went through ${screens} screens. ${names.size} names, in order:\n${[...names].slice(0, 400).join("\n")}`,
      images: pictures,
    };
  };

  const act = async (call: SkyDoveCall): Promise<Reply> => {
    if (call.tool === "look") {
      const look = await picture();
      remember(look);
      return {
        ok: true,
        text: `The picture is ${look.image.width} wide and ${look.image.height} high.`,
        images: [look.image],
      };
    }
    if (call.tool === "controls") {
      const look = await picture();
      remember(look);
      const win = await front();
      return done(
        (win ? describe(await controlsOf(win, look.scale, look.screen)) : "") ||
          "No controls found. Use look.",
      );
    }
    if (call.tool === "write_on_screen") {
      const [x, y] = toScreen(call.x, call.y);
      return {
        ...done("Written."),
        note: { x, y, text: call.text.slice(0, 300), big: call.big === true },
      };
    }
    if (call.tool === "draw_on_screen") {
      return {
        ...done("Drawn."),
        drawing: {
          points: call.points.map(([x, y]) => {
            const [sx, sy] = toScreen(x, y);
            return { x: sx, y: sy };
          }),
        },
      };
    }
    // Keyboard calls wait for the pause themselves, since they judge the window they began in.
    if (call.tool !== "press" && call.tool !== "type_text" && userMoved()) {
      if (POINT_TOOLS.has(call.tool)) return pausedAtPoint();
      if (!(await waitForUserPause())) return refused(USER_BUSY);
      markSeen();
    }
    switch (call.tool) {
      case "look_through":
        return lookThrough(call.x, call.y, call.pages ?? 12);
      case "click":
        return clickAt(
          call.x,
          call.y,
          call.button === "right"
            ? cua.ClickButton.Right
            : call.button === "middle"
              ? cua.ClickButton.Middle
              : cua.ClickButton.Left,
          call.count,
        );
      case "click_name": {
        const look = await picture();
        remember(look);
        const win = await front();
        const controls = win ? await controlsOf(win, look.scale, look.screen) : [];
        const query = call.name.toLowerCase();
        const exact = controls.filter((c) => c.name.toLowerCase() === query);
        const found =
          exact.length > 0 ? exact : controls.filter((c) => c.name.toLowerCase().includes(query));
        if (found.length !== 1)
          return refused(
            `${found.length} controls are named like that. Use click with a position from controls.`,
          );
        return clickAt(
          found[0]!.x,
          found[0]!.y,
          call.right ? cua.ClickButton.Right : cua.ClickButton.Left,
        );
      }
      case "point_at": {
        const [x, y] = toScreen(call.x, call.y);
        if (!(await glideTo(x, y))) return pausedAtPoint();
        await hands.moveCursor({
          x,
          y,
          target: cua.ActionTarget.Desktop.new(primary),
          session: SESSION,
        });
        return done("Pointing.");
      }
      case "scroll": {
        const [x, y] = toScreen(call.x, call.y);
        if (!(await glideTo(x, y))) return pausedAtPoint();
        await hands.scroll({
          x,
          y,
          direction: call.notches >= 0 ? cua.ScrollDirection.Up : cua.ScrollDirection.Down,
          by: cua.ScrollBy.Line,
          amount: BigInt(Math.min(Math.abs(call.notches), 60)),
          deliveryMode: cua.InputDeliveryMode.Foreground,
          target: cua.ActionTarget.Desktop.new(primary),
        });
        return done("Scrolled.");
      }
      case "drag": {
        const [x1, y1] = toScreen(call.x1, call.y1);
        const [x2, y2] = toScreen(call.x2, call.y2);
        if (!(await glideTo(x1, y1))) return pausedAtPoint();
        await hands.drag({
          fromX: x1,
          fromY: y1,
          toX: x2,
          toY: y2,
          durationMs: 400n,
          target: cua.ActionTarget.Desktop.new(primary),
        });
        return done("Dragged.");
      }
      case "press":
        return press(call.keys);
      case "type_text":
        return typeText(call.text, call.replace === true);
      case "open_program":
        return openProgram(call.name, call.new_window === true);
      case "open_folder":
        return openFolder(call.name);
      case "switch_window": {
        const { win } = await findWindow(call.name);
        return activate(win);
      }
      case "close_window":
        return closeWindows(call.name, call.all_of_them === true);
      case "close_tab":
        return closeTab(call.name);
      case "minimize": {
        const { win } = await findWindow(call.name);
        native.setState(BigInt(win.windowId), 6);
        return done(`Minimized ${win.title}.`);
      }
      case "maximize": {
        const { win } = await findWindow(call.name);
        native.setState(BigInt(win.windowId), 3);
        return done(`Maximized ${win.title}.`);
      }
      case "side_by_side": {
        const left = (await findWindow(call.left)).win;
        const right = (await findWindow(call.right)).win;
        const screen = context.screens[0]?.bounds ?? { x: 0, y: 0, width: 0, height: 0 };
        const half = Math.floor(screen.width / 2);
        const frames = [
          [left, screen.x],
          [right, screen.x + half],
        ] as const;
        for (const [win, x] of frames) {
          native.setState(BigInt(win.windowId), 9);
          await driver.setWindowFrame({
            pid: win.pid ?? 0,
            windowId: win.windowId,
            x,
            y: screen.y,
            width: half,
            height: screen.height,
            session: SESSION,
          });
          await activate(win);
        }
        return done("Side by side.");
      }
      default:
        return refused("Unknown action.");
    }
  };

  const describeTask = async (): Promise<Reply> => {
    task++;
    const look = await picture();
    remember(look);
    const list = (await windows()).slice(0, 12);
    const open = list.map((win) => `- ${win.title} (${win.appName})`).join("\n");
    const top = list.slice(0, 6);
    const controls = (await Promise.all(top.map((win) => controlsOf(win, look.scale, look.screen))))
      .flat()
      .slice(0, 120);
    return {
      ok: true,
      text: `The picture is ${look.image.width} wide and ${look.image.height} high.\nOpen windows, front first:\n${open}\n\nVisible controls:\n${describe(controls)}`,
      images: [look.image],
    };
  };

  const run = async (request: SkyDoveWorkerRequest) => {
    context = request;
    let reply: Reply;
    try {
      reply =
        request.call.tool === "task"
          ? await describeTask()
          : await act(request.call as SkyDoveCall);
    } catch (error) {
      reply = refused(error instanceof Error ? error.message : "The screen action failed.");
    }
    process.send?.({ id: request.id, ...reply } satisfies SkyDoveWorkerReply);
  };

  let queue = Promise.resolve();
  process.on("message", (request: SkyDoveWorkerRequest) => {
    queue = queue.then(() => run(request));
  });
  process.send?.("ready");
}

process.once("disconnect", () => process.exit(0));
void start().catch((error: unknown) => {
  const startFailure = (error instanceof Error ? error.message : String(error)).slice(0, 300);
  process.send?.({ startFailure } satisfies SkyDoveStartFailure, () => process.exit(1));
});
