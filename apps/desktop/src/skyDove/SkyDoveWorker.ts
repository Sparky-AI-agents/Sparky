// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- This desktop-only helper is a plain Node child outside any Effect runtime.
// Screen control runs in a Node-mode child, so a native crash or stall cannot take the app with it.
// Parts of the safety rules follow skydove-sdk (MIT), Copyright (c) 2026 Vibhek Soni.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { Element, Screenshot } from "@crowecawcaw/xa11y";
import type { SkyDoveCall } from "@sparky/contracts";

type Rect = { x: number; y: number; width: number; height: number };

export type SkyDoveScreen = { readonly bounds: Rect; readonly workArea: Rect };

export type SkyDoveWorkerRequest = {
  readonly id: number;
  readonly call: SkyDoveCall | { readonly tool: "task" };
  /** In physical pixels, primary first. */
  readonly screens: ReadonlyArray<SkyDoveScreen>;
  /** The Sparky process that owns every Sparky window. */
  readonly ownPid: number;
};

export type SkyDoveWorkerReply = {
  readonly id: number;
  readonly ok: boolean;
  readonly text: string;
  /** PNG, base64. */
  readonly images: ReadonlyArray<{ data: string; width: number; height: number }>;
  /** A note to draw at a desktop point. */
  readonly note?: { x: number; y: number; text: string; big: boolean };
};

type Reply = Omit<SkyDoveWorkerReply, "id">;

type Win = {
  element: Element;
  pid: number;
  app: string;
  name: string;
  bounds: Rect;
  active: boolean;
  minimized: boolean;
};

type Control = { role: string; name: string; bounds: Rect };

const CONTROL_ROLES = new Set([
  "button",
  "check_box",
  "combo_box",
  "document",
  "link",
  "list_item",
  "menu_item",
  "radio_button",
  "slider",
  "spin_button",
  "split_button",
  "tab",
  "tab_item",
  "table_cell",
  "text_area",
  "text_field",
  "tree_item",
  "web_area",
]);
const NO_TYPING_ROLES = new Set([
  "button",
  "check_box",
  "link",
  "radio_button",
  "slider",
  "split_button",
  "tab",
  "tab_item",
]);
const KEY_NAMES: Record<string, string> = {
  backspace: "Backspace",
  del: "Delete",
  delete: "Delete",
  down: "ArrowDown",
  end: "End",
  enter: "Enter",
  esc: "Escape",
  escape: "Escape",
  home: "Home",
  insert: "Insert",
  left: "ArrowLeft",
  pagedown: "PageDown",
  pageup: "PageUp",
  return: "Enter",
  right: "ArrowRight",
  space: "Space",
  tab: "Tab",
  up: "ArrowUp",
};
const MODIFIERS: Record<string, string> = {
  alt: "Alt",
  cmd: "Meta",
  control: "Ctrl",
  ctrl: "Ctrl",
  meta: "Meta",
  shift: "Shift",
  win: "Meta",
};
const SHELL_FOLDERS: Record<string, string> = {
  desktop: "shell:Desktop",
  documents: "shell:Personal",
  downloads: "shell:Downloads",
  music: "shell:My Music",
  pictures: "shell:My Pictures",
  videos: "shell:My Video",
};
const TERMINALS = /^(cmd|conhost|powershell|pwsh|windowsterminal)\b/i;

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
const center = (rect: Rect): [number, number] => [
  Math.round(rect.x + rect.width / 2),
  Math.round(rect.y + rect.height / 2),
];
const inside = (rect: Rect, [x, y]: [number, number]) =>
  x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;

async function loadNative() {
  const imported = await import("koffi");
  const koffi = imported.default ?? imported;
  const user32 = koffi.load("user32.dll");
  const kernel32 = koffi.load("kernel32.dll");
  koffi.struct("SkyDovePoint", { x: "int32", y: "int32" });
  koffi.struct("SkyDoveLastInput", { cbSize: "uint32", dwTime: "uint32" });
  user32.func("__stdcall", "SetProcessDpiAwarenessContext", "int", ["intptr"])(-4);
  const lastInputInfo = user32.func("__stdcall", "GetLastInputInfo", "int", [
    koffi.inout(koffi.pointer("SkyDoveLastInput")),
  ]);
  const windowFromPoint = user32.func("__stdcall", "WindowFromPoint", "intptr", ["SkyDovePoint"]);
  const getAncestor = user32.func("__stdcall", "GetAncestor", "intptr", ["intptr", "uint32"]);
  const windowProcess = user32.func("__stdcall", "GetWindowThreadProcessId", "uint32", [
    "intptr",
    koffi.out(koffi.pointer("uint32")),
  ]);
  const sendMessage = user32.func("__stdcall", "SendMessageTimeoutW", "intptr", [
    "intptr",
    "uint32",
    "uintptr",
    "intptr",
    "uint32",
    "uint32",
    koffi.out(koffi.pointer("uintptr")),
  ]);
  const tickCount = kernel32.func("__stdcall", "GetTickCount", "uint32", []);
  const rootAt = ([x, y]: [number, number]) => getAncestor(windowFromPoint({ x, y }), 2);
  return {
    lastInput: (): number => {
      const info = { cbSize: 8, dwTime: 0 };
      lastInputInfo(info);
      return info.dwTime;
    },
    idleFor: (since: number): number => (tickCount() - since) >>> 0,
    pidAt: (point: [number, number]): number => {
      const pid = [0];
      windowProcess(rootAt(point), pid);
      return pid[0]!;
    },
    /** WM_NCHITTEST answers HTCLOSE over a window's own close button. */
    closeBoxAt: (point: [number, number]): boolean => {
      const hit = [0];
      const position = (point[1] << 16) | (point[0] & 0xffff);
      sendMessage(rootAt(point), 0x84, 0, position, 2, 500, hit);
      return Number(hit[0]) === 20;
    },
  };
}

async function start() {
  const native = await loadNative();
  const imported = await import("@crowecawcaw/xa11y");
  const xa11y = (imported as unknown as { readonly default?: typeof imported }).default ?? imported;
  const input = xa11y.inputSim();

  let context: Pick<SkyDoveWorkerRequest, "screens" | "ownPid"> = { screens: [], ownPid: 0 };
  let view: Screenshot | undefined;
  let seenInput = native.lastInput();
  let task = 0;
  let askedToCloseSparky: { task: number; at: number } | undefined;

  const listWindows = async (): Promise<Array<Win>> => {
    const apps = await xa11y.App.list();
    const found = await Promise.all(
      apps.map(async (app) =>
        (await app.windows().catch(() => [])).flatMap((element): Array<Win> => {
          const { bounds, name } = element;
          const pid = app.pid ?? element.pid ?? 0;
          const minimized = element.minimized === true;
          if (!name || !bounds || name === "Program Manager") return [];
          if (!minimized && (bounds.width < 100 || bounds.height < 50)) return [];
          if (pid === context.ownPid && name.startsWith("SkyDove")) return [];
          return [
            { element, pid, app: app.name, name, bounds, active: element.active, minimized },
          ];
        }),
      ),
    );
    return found.flat().sort((left, right) => Number(right.active) - Number(left.active));
  };

  const walk = async (root: Element, visit: (element: Element) => boolean, budget = 2_500) => {
    const deadline = Date.now() + 3_000;
    const queue = [root];
    for (let index = 0; index < queue.length && index < budget; index++) {
      if (Date.now() > deadline) return;
      const element = queue[index]!;
      if (visit(element)) return;
      for (const child of await element.children().catch(() => [])) {
        if (child.visible) queue.push(child);
      }
    }
  };

  const activeScreen = async () => {
    const app = await xa11y.App.foreground({ timeout: 0 }).catch(() => undefined);
    const windows = await app?.windows().catch(() => []);
    const bounds = (windows?.find((window) => window.active) ?? windows?.[0])?.bounds;
    return (
      (bounds && context.screens.find((screen) => inside(screen.bounds, center(bounds)))) ??
      context.screens[0]!
    );
  };

  const capture = async (maxWidth = 1_920) => {
    const screen = await activeScreen();
    let shot = await xa11y.screenshot({ region: screen.bounds });
    if (shot.width > maxWidth) {
      shot = shot.resize(maxWidth, Math.round((shot.height * maxWidth) / shot.width));
    }
    return { screen, shot, png: shot.toPng().toString("base64") };
  };

  const look = async () => {
    const taken = await capture();
    view = taken.shot;
    seenInput = native.lastInput();
    return taken;
  };

  const controlsOn = async (windows: ReadonlyArray<Win>, screen: SkyDoveScreen) => {
    const controls: Array<Control> = [];
    for (const win of windows) {
      if (win.minimized || controls.length >= 150) continue;
      await walk(win.element, (element) => {
        const { bounds, name, role } = element;
        if (
          CONTROL_ROLES.has(role) &&
          name &&
          bounds &&
          bounds.width > 0 &&
          bounds.height > 0 &&
          inside(screen.bounds, center(bounds)) &&
          native.pidAt(center(bounds)) === win.pid
        ) {
          controls.push({ role, name, bounds });
        }
        return controls.length >= 150;
      });
    }
    return controls;
  };

  const describe = (controls: ReadonlyArray<Control>, shot: Screenshot) =>
    controls
      .map((control) => {
        const [x, y] = shot.desktopToImage(...center(control.bounds));
        const name = control.name.replace(/\s+/g, " ").slice(0, 60);
        return `${Math.round(x!)},${Math.round(y!)} ${control.role.replaceAll("_", " ")} "${name}"`;
      })
      .join("\n");

  const desktopPoint = (x: number, y: number): [number, number] => {
    if (!view) throw new Error("Call look first.");
    const [left, top] = view.imageToDesktop(x, y);
    return [Math.round(left!), Math.round(top!)];
  };

  const userTookOver = async () => {
    if (native.lastInput() === seenInput) return false;
    for (let attempt = 0; attempt < 4 && native.idleFor(native.lastInput()) < 600; attempt++) {
      await sleep(600);
    }
    return true;
  };

  /** Refuses input into Sparky, so the agent cannot approve its own requests. */
  const offLimits = (point: [number, number]) =>
    native.pidAt(point) === context.ownPid
      ? refused("Not done: SkyDove does not click or type inside Sparky.")
      : undefined;

  const keyboardOffLimits = async () => {
    const app = await xa11y.App.foreground({ timeout: 0 }).catch(() => undefined);
    return app?.pid === context.ownPid
      ? refused("Not done: Sparky is in front. SkyDove does not type inside Sparky.")
      : undefined;
  };

  const clickAt = async (
    point: [number, number],
    button: "left" | "right" | "middle" = "left",
    count = 1,
  ) => {
    const blocked = offLimits(point);
    if (blocked) return blocked;
    if (native.closeBoxAt(point)) {
      return refused("Not clicked: that X closes the whole window. Use close_window or close_tab.");
    }
    await input.click(point, { button, count: Math.min(Math.max(count, 1), 3) });
    return done("Clicked.");
  };

  const findWindow = async (name: string) => {
    const windows = await listWindows();
    const found = windows.filter((win) => matches(name, `${win.name} ${win.app}`));
    const exact = found.find((win) => win.name.toLowerCase() === name.toLowerCase());
    const win = exact ?? found[0];
    if (!win) {
      throw new Error(
        `No window matches "${name}". Open: ${windows.map((entry) => entry.name).join("; ")}`,
      );
    }
    return { win, found, exact: exact !== undefined };
  };

  const tabsIn = async (win: Win) => {
    const tabs: Array<Element> = [];
    await walk(win.element, (element) => {
      if ((element.role === "tab" || element.role === "tab_item") && element.name) {
        tabs.push(element);
      }
      return false;
    });
    return tabs;
  };

  const closeWindows = async (name: string, all: boolean): Promise<Reply> => {
    const windows = await listWindows();
    const found = windows.filter((win) => matches(name, `${win.name} ${win.app}`));
    const exact = found.filter((win) => win.name.toLowerCase() === name.toLowerCase());
    const targets = all ? found.filter((win) => !TERMINALS.test(win.app)) : exact;
    if (!all && targets.length === 0 && found.length === 1) targets.push(found[0]!);
    if (targets.length === 0) {
      return refused(
        `Name one window by its whole title. Open: ${(found.length > 0 ? found : windows).map((win) => win.name).join("; ")}`,
      );
    }
    if (targets.some((win) => win.pid === context.ownPid)) {
      const asked = askedToCloseSparky;
      if (!asked || asked.task >= task || Date.now() - asked.at > 180_000) {
        askedToCloseSparky = { task, at: Date.now() };
        return refused(
          "Not closed: that is Sparky itself. Ask in your final answer whether they really want to close it, and wait for their reply.",
        );
      }
    }
    if (!all && exact.length === 0) {
      const tabs = await tabsIn(targets[0]!);
      if (tabs.length > 1 && tabs.some((tab) => matches(name, tab.name ?? ""))) {
        return refused("Not closed: that names one tab of a window. Use close_tab.");
      }
    }
    for (const win of targets) await win.element.close();
    await sleep(600);
    const left = (await listWindows()).filter((win) =>
      targets.some((target) => target.pid === win.pid && target.name === win.name),
    );
    return left.length === 0
      ? done(`Closed ${targets.map((win) => win.name).join("; ")}.`)
      : refused(
          `Still open, perhaps asking to save: ${left.map((win) => win.name).join("; ")}. Look.`,
        );
  };

  const closeTab = async (name: string): Promise<Reply> => {
    const found: Array<{ tab: Element; win: Win; siblings: number }> = [];
    for (const win of await listWindows()) {
      if (win.minimized) continue;
      const tabs = await tabsIn(win);
      for (const tab of tabs) {
        if (matches(name, tab.name ?? "")) found.push({ tab, win, siblings: tabs.length });
      }
    }
    if (found.length !== 1) {
      return refused(
        found.length === 0
          ? `No tab matches "${name}".`
          : `Several tabs match: ${found.map((entry) => entry.tab.name).join("; ")}`,
      );
    }
    const { tab, win, siblings } = found[0]!;
    if (siblings < 2) return refused("Not closed: it is the only tab, so the window would close.");
    await win.element.activate().catch(() => undefined);
    await sleep(200);
    if (!tab.bounds) return refused("That tab is not on screen.");
    const clicked = await clickAt(center(tab.bounds), "middle");
    if (!clicked.ok) return clicked;
    await sleep(500);
    const still = (await tabsIn(win)).some((entry) => entry.name === tab.name);
    return still ? refused("The tab is still there. Look.") : done(`Closed the tab ${tab.name}.`);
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
      const open = (await listWindows()).find((win) => matches(name, `${win.name} ${win.app}`));
      if (open) {
        await open.element.activate();
        return done(`Switched to ${open.name}.`);
      }
    }
    const apps = await startApps();
    const query = name.toLowerCase();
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
      // Explorer runs a file it is given, so only a folder is ever passed on.
      const folder = await NodeFSP.stat(name).catch(() => undefined);
      if (!NodePath.isAbsolute(name) || !folder?.isDirectory()) {
        return refused(`"${name}" is not a folder. Give its full path.`);
      }
    }
    launch(known ?? name);
    return done("Opened.");
  };

  const press = async (keys: string): Promise<Reply> => {
    const parts = keys.toLowerCase().replace(/\s+/g, "").split("+");
    const last = parts.pop()!;
    const held = parts.map((part) => MODIFIERS[part.replace(/^[lr](?=ctrl|alt|shift|win)/, "")]);
    const key =
      KEY_NAMES[last] ??
      (/^f([1-9]|1[0-2])$/.test(last) ? last.toUpperCase() : last.length === 1 ? last : undefined);
    if (!key || held.includes(undefined)) return refused(`Unknown keys "${keys}".`);
    const has = (modifier: string) => held.includes(modifier);
    if (
      (has("Alt") && key === "F4") ||
      (has("Ctrl") && key === "q") ||
      (has("Ctrl") && has("Shift") && key === "w")
    ) {
      return refused("Not pressed: that closes a whole window. Use close_window.");
    }
    const blocked = await keyboardOffLimits();
    if (blocked) return blocked;
    if (held.length === 0) await input.press(key);
    else await input.chord(key, held as Array<string>);
    return done("Pressed.");
  };

  const typeText = async (text: string, replace: boolean): Promise<Reply> => {
    const blocked = await keyboardOffLimits();
    if (blocked) return blocked;
    const active = (await listWindows()).find((win) => win.active);
    let focused: Element | undefined;
    if (active) {
      await walk(active.element, (element) => {
        if (element.focused && element.role !== "window") focused = element;
        return focused !== undefined;
      });
    }
    if (
      focused &&
      (NO_TYPING_ROLES.has(focused.role) ||
        ((focused.role === "document" || focused.role === "web_area") && !focused.editable))
    ) {
      return refused("Not typed: the cursor is not in a text box. Click the box first.");
    }
    if (replace) await input.chord("a", ["Ctrl"]);
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      if (index > 0) await input.press("Enter");
      if (line) await input.typeText(line);
    }
    return done("Typed.");
  };

  const lookThrough = async (x: number, y: number, pages: number): Promise<Reply> => {
    const point = desktopPoint(x, y);
    const blocked = offLimits(point);
    if (blocked) return blocked;
    await input.scroll(point, 0, -60);
    await sleep(500);
    const names = new Set<string>();
    const pictures: Array<SkyDoveWorkerReply["images"][number]> = [];
    let previous = "";
    let screens = 0;
    for (; screens < Math.min(Math.max(pages, 1), 25); screens++) {
      if (native.lastInput() !== seenInput && screens > 0) break;
      const { screen, shot, png } = await capture(1_280);
      const active = (await listWindows()).filter((win) => win.active);
      const items = (await controlsOn(active, screen))
        .filter((control) => ["list_item", "link", "tree_item"].includes(control.role))
        .map((control) => control.name);
      if (png === previous) break;
      previous = png;
      for (const item of items) names.add(item);
      if (pictures.length < 6) {
        pictures.push({ data: png, width: shot.width, height: shot.height });
      }
      await input.scroll(point, 0, 5);
      seenInput = native.lastInput();
      await sleep(600);
    }
    await input.scroll(point, 0, -60);
    return {
      ok: true,
      text: `Went through ${screens} screens. ${names.size} names, in order:\n${[...names].slice(0, 400).join("\n")}`,
      images: pictures,
    };
  };

  const act = async (call: SkyDoveCall): Promise<Reply> => {
    switch (call.tool) {
      case "look": {
        const { shot, png } = await look();
        return {
          ok: true,
          text: `The picture is ${shot.width} wide and ${shot.height} high.`,
          images: [{ data: png, width: shot.width, height: shot.height }],
        };
      }
      case "controls": {
        const { screen, shot } = await look();
        const controls = await controlsOn(await listWindows(), screen);
        return done(describe(controls, shot) || "No controls found. Use look.");
      }
      case "write_on_screen": {
        const [x, y] = desktopPoint(call.x, call.y);
        return {
          ...done("Written."),
          note: { x, y, text: call.text.slice(0, 300), big: call.big === true },
        };
      }
      default:
        break;
    }
    if (await userTookOver()) {
      return refused(
        "Not done: the user is using the PC. Call look, then do it once more if it still fits.",
      );
    }
    switch (call.tool) {
      case "look_through":
        return lookThrough(call.x, call.y, call.pages ?? 12);
      case "click":
        return clickAt(desktopPoint(call.x, call.y), call.button, call.count);
      case "click_name": {
        const { screen } = await capture();
        const controls = await controlsOn(await listWindows(), screen);
        const query = call.name.toLowerCase();
        const exact = controls.filter((control) => control.name.toLowerCase() === query);
        const found =
          exact.length > 0
            ? exact
            : controls.filter((control) => control.name.toLowerCase().includes(query));
        if (found.length !== 1) {
          return refused(
            `${found.length} controls are named like that. Use click with a position from controls.`,
          );
        }
        return clickAt(center(found[0]!.bounds), call.right ? "right" : "left");
      }
      case "point_at": {
        await input.moveTo(desktopPoint(call.x, call.y));
        return done("Pointing.");
      }
      case "scroll": {
        const point = desktopPoint(call.x, call.y);
        const blocked = offLimits(point);
        if (blocked) return blocked;
        await input.scroll(point, 0, -Math.min(Math.max(call.notches, -60), 60));
        return done("Scrolled.");
      }
      case "drag": {
        const from = desktopPoint(call.x1, call.y1);
        const to = desktopPoint(call.x2, call.y2);
        const blocked = offLimits(from) ?? offLimits(to);
        if (blocked) return blocked;
        await input.drag(from, to, { duration: 400 });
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
        await win.element.activate();
        return done(`Switched to ${win.name}.`);
      }
      case "close_window":
        return closeWindows(call.name, call.all_of_them === true);
      case "close_tab":
        return closeTab(call.name);
      case "minimize": {
        const { win } = await findWindow(call.name);
        await win.element.minimize();
        return done(`Minimized ${win.name}.`);
      }
      case "maximize": {
        const { win } = await findWindow(call.name);
        await win.element.maximize();
        return done(`Maximized ${win.name}.`);
      }
      case "side_by_side": {
        const left = (await findWindow(call.left)).win;
        const right = (await findWindow(call.right)).win;
        const area = (
          context.screens.find((screen) => inside(screen.bounds, center(left.bounds))) ??
          context.screens[0]!
        ).workArea;
        const half = Math.floor(area.width / 2);
        for (const [win, x] of [
          [left, area.x],
          [right, area.x + half],
        ] as const) {
          await win.element.restore().catch(() => undefined);
          await win.element.moveTo(x, area.y);
          await win.element.resizeTo(half, area.height);
          await win.element.activate().catch(() => undefined);
        }
        return done("Side by side.");
      }
    }
  };

  const describeTask = async (): Promise<Reply> => {
    task++;
    const { screen, shot, png } = await look();
    const windows = await listWindows();
    const controls = await controlsOn(windows.slice(0, 6), screen);
    const open = windows
      .slice(0, 12)
      .map((win) => `- ${win.name} (${win.app}${win.minimized ? ", minimized" : ""})`)
      .join("\n");
    return {
      ok: true,
      text: `The picture is ${shot.width} wide and ${shot.height} high.\nOpen windows, front first:\n${open}\n\nVisible controls:\n${describe(controls.slice(0, 120), shot)}`,
      images: [{ data: png, width: shot.width, height: shot.height }],
    };
  };

  const run = async (request: SkyDoveWorkerRequest) => {
    context = request;
    const { call } = request;
    let reply: Reply;
    try {
      if (call.tool === "task") reply = await describeTask();
      else {
        reply = await act(call);
        if (call.tool !== "look" && call.tool !== "controls" && reply.ok) {
          await sleep(80);
          seenInput = native.lastInput();
        }
      }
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
void start().catch(() => process.exit(1));
