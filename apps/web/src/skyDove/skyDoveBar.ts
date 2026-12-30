// The bar: a white pill at the top of the screen with the Sparky cube, the state or a text box,
// a stop button while it works, and a microphone. Drawn into the pop-up window the desktop opened.
// Plain DOM on purpose: the pop-up is its own document, and nothing here animates while it waits.
import { msg } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";

import logoUrl from "../assets/sparky-logo-mask-256.png?inline";
import type { SkyDoveState } from "./skyDoveSession";

/** The bar's own words; the host resolves them into the user's language on each update. */
const BAR_TEXT = {
  placeholder: msg("What should I do?"),
  inputLabel: msg("What should SkyDove do?"),
  stop: msg("Stop"),
  settings: msg("Settings"),
  micOn: msg("Turn the microphone on"),
  micOff: msg("Turn the microphone off"),
  clickToType: msg("Click to type"),
  listening: msg("Listening"),
} as const;

interface SkyDoveBarHandlers {
  readonly text: (text: string) => void;
  readonly stop: () => void;
  readonly mic: () => void;
  readonly more: () => void;
  readonly focusInput: () => void;
  readonly blurInput: () => void;
}

const STYLE = `
:root { --back: #ffffff; --edge: rgba(0,0,0,.12); --ink: #16181c; --dim: #666d78; --blue: #175bff; color-scheme: light dark; }
@media (prefers-color-scheme: dark) { :root { --back: #17191d; --edge: rgba(255,255,255,.14); --ink: #f3f5f8; --dim: #a2a9b4; --blue: #4d8bff; } }
* { box-sizing: border-box; margin: 0; }
html, body { background: transparent; overflow: hidden; height: 100%; }
body { font: 500 13.5px/20px "Segoe UI Variable Text", "Segoe UI", sans-serif; color: var(--ink); display: flex; justify-content: center; user-select: none; }
#bar { margin-top: 4px; height: 42px; width: 300px; display: flex; align-items: center; gap: 4px; padding: 0 5px 0 13px; border-radius: 21px; background: var(--back); border: 1px solid var(--edge); box-shadow: 0 6px 18px rgba(0,0,0,.24); }
#bar.writing { width: 470px; }
#cube { width: 18px; height: 18px; flex: none; margin-right: 6px; background: var(--blue); -webkit-mask: url(${logoUrl}) center / contain no-repeat; mask: url(${logoUrl}) center / contain no-repeat; }
#text { flex: 1; min-width: 0; height: 100%; display: flex; align-items: center; cursor: text; }
#words { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--dim); }
#input { display: none; width: 100%; border: 0; outline: 0; background: none; color: inherit; font: inherit; user-select: text; }
#bar.writing #input { display: block; } #bar.writing #words { display: none; }
button { flex: none; width: 32px; height: 32px; border: 0; border-radius: 16px; background: none; color: var(--dim); display: grid; place-items: center; cursor: pointer; }
button:hover { background: rgba(127,127,127,.14); color: var(--ink); }
button:focus-visible { outline: 2px solid var(--blue); outline-offset: -2px; }
svg { width: 17px; height: 17px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
#mic.on { color: var(--blue); }
#mic .off { display: none; } #mic:not(.on) .off { display: inline; }
#stop { display: none; background: var(--blue); color: #fff; width: 28px; height: 28px; margin: 0 2px; }
#bar.busy #stop { display: grid; }
#stop svg { fill: currentColor; width: 12px; height: 12px; stroke: none; }
`;

const MIC = `<svg viewBox="0 0 24 24"><rect x="9" y="2.5" width="6" height="11.5" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5"/><path class="off" d="M4 4l16 16"/></svg>`;
const STOP = `<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3"/></svg>`;
const MORE = `<svg viewBox="0 0 24 24"><path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/></svg>`;

/** Builds the bar in `doc`, and returns what to call when the state changes. */
export function mountSkyDoveBar(doc: Document, handlers: SkyDoveBarHandlers) {
  doc.title = "SkyDove";
  const style = doc.createElement("style");
  style.textContent = STYLE;
  doc.head.append(style);
  doc.body.innerHTML = `<div id="bar"><span id="cube"></span><div id="text"><span id="words"></span><input id="input" spellcheck="false" maxlength="4000"></div><button id="stop">${STOP}</button><button id="mic" aria-pressed="false">${MIC}</button><button id="more">${MORE}</button></div>`;
  const $ = <T extends Element>(id: string) => doc.getElementById(id) as unknown as T;
  const bar = $<HTMLDivElement>("bar");
  const input = $<HTMLInputElement>("input");
  const words = $<HTMLSpanElement>("words");
  const mic = $<HTMLButtonElement>("mic");

  const writing = (on: boolean) => {
    bar.classList.toggle("writing", on);
    if (on) input.focus();
  };
  $<HTMLDivElement>("text").addEventListener("click", () => {
    if (bar.classList.contains("writing")) return;
    handlers.focusInput();
    writing(true);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing && input.value.trim()) {
      handlers.text(input.value.trim());
      input.value = "";
      writing(false);
      handlers.blurInput();
    }
    if (event.key === "Escape") {
      writing(false);
      handlers.blurInput();
    }
  });
  input.addEventListener("blur", () => {
    writing(false);
    handlers.blurInput();
  });
  // The window takes focus only for its text box, also when the system-wide shortcut gives it focus.
  doc.defaultView?.addEventListener("focus", () => writing(true));
  $<HTMLButtonElement>("stop").addEventListener("click", handlers.stop);
  mic.addEventListener("click", handlers.mic);
  $<HTMLButtonElement>("more").addEventListener("click", handlers.more);

  return {
    update: (state: SkyDoveState, resolve: MessageResolver) => {
      bar.classList.toggle("busy", state.status === "working");
      words.textContent =
        state.line !== null
          ? resolve(state.line)
          : resolve(state.mic ? BAR_TEXT.listening : BAR_TEXT.clickToType);
      input.placeholder = resolve(BAR_TEXT.placeholder);
      input.setAttribute("aria-label", resolve(BAR_TEXT.inputLabel));
      const stop = $<HTMLButtonElement>("stop");
      stop.title = resolve(BAR_TEXT.stop);
      stop.setAttribute("aria-label", resolve(BAR_TEXT.stop));
      const more = $<HTMLButtonElement>("more");
      more.title = resolve(BAR_TEXT.settings);
      more.setAttribute("aria-label", resolve(BAR_TEXT.settings));
      mic.classList.toggle("on", state.mic);
      mic.setAttribute("aria-pressed", String(state.mic));
      mic.title = resolve(state.mic ? BAR_TEXT.micOff : BAR_TEXT.micOn);
    },
    /** Switches to the text box and gives it the keyboard. */
    focusText: () => writing(true),
  };
}
