// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- Runs in the isolated preview preload, not inside an Effect runtime.
import type { DesktopGameModeInput } from "@sparky/contracts";

import { recordingKeyLabel, recordingKeysAreSensitive } from "./RecordingInput.ts";

const STALL_MS = 200;
const FRAME_WINDOW_MS = 5_000;
const SLOW_FPS = 30;
const MOUSE_BUTTONS = ["left", "middle", "right", "back", "forward"] as const;

/**
 * Reports what the player did and how the page kept up. Game mode's counterpart to the recording
 * cursor, without drawing anything over the game. Returns a dispose function.
 */
export function installGameRecorder(
  document: Document,
  window: Window,
  emit: (input: DesktopGameModeInput) => void,
): () => void {
  const isMac = /Mac/.test(window.navigator.platform);
  // A "show password" toggle turns the field into a text input; it stays private.
  const passwordFields = new WeakSet<Element>();
  const focusedElement = () => {
    let element = document.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    return element;
  };
  const passwordFocused = () => {
    const element = focusedElement();
    if (!element) return false;
    const autocomplete = element.getAttribute("autocomplete") ?? "";
    if (
      element.getAttribute("type")?.toLowerCase() === "password" ||
      /password|one-time-code|cc-/i.test(autocomplete)
    ) {
      passwordFields.add(element);
    }
    return passwordFields.has(element);
  };

  const keys = new Map<string, { readonly label: string; readonly at: number }>();
  const releaseKey = (id: string) => {
    const held = keys.get(id);
    if (!held) return;
    keys.delete(id);
    emit({ type: "key", label: held.label, heldMs: window.performance.now() - held.at });
  };
  const keyDown = (event: KeyboardEvent) => {
    if (!event.isTrusted || event.repeat || event.isComposing) return;
    // Decided on press: a key that typed into a password field is never reported.
    if (passwordFocused() || recordingKeysAreSensitive(document)) return;
    const label = recordingKeyLabel(event, isMac);
    if (label !== null) keys.set(event.code || event.key, { label, at: window.performance.now() });
  };
  const keyUp = (event: KeyboardEvent) => releaseKey(event.code || event.key);

  const point = (event: PointerEvent) => ({
    x: Math.round((event.clientX / Math.max(1, window.innerWidth)) * 100),
    y: Math.round((event.clientY / Math.max(1, window.innerHeight)) * 100),
  });
  const buttons = new Map<
    number,
    { readonly at: number; readonly x: number; readonly y: number }
  >();
  const pointerDown = (event: PointerEvent) => {
    if (event.isTrusted) {
      buttons.set(event.button, { at: window.performance.now(), ...point(event) });
    }
  };
  const releaseButton = (id: number, end?: { readonly x: number; readonly y: number }) => {
    const held = buttons.get(id);
    const button = MOUSE_BUTTONS[id];
    buttons.delete(id);
    if (!held || !button) return;
    const dragged = end && Math.hypot(end.x - held.x, end.y - held.y) > 5;
    emit({
      type: "mouse",
      button,
      at: { x: held.x, y: held.y },
      draggedTo: dragged ? end : null,
      heldMs: window.performance.now() - held.at,
    });
  };
  const pointerUp = (event: PointerEvent) => releaseButton(event.button, point(event));

  // A release outside the page never arrives.
  const releaseAll = () => {
    for (const id of [...keys.keys()]) releaseKey(id);
    for (const id of [...buttons.keys()]) releaseButton(id);
  };

  let privateActive = false;
  const reportPrivate = () => {
    const next = passwordFocused();
    if (next === privateActive) return;
    privateActive = next;
    emit({ type: "private", active: next });
  };
  // Focus has not landed yet while focusout runs.
  let focusTimer: number | undefined;
  const focusChanged = () => {
    window.clearTimeout(focusTimer);
    focusTimer = window.setTimeout(reportPrivate, 0);
  };

  let frame = 0;
  let previous: number | null = null;
  let windowStart = 0;
  let frames = 0;
  const tick = (now: number) => {
    frame = window.requestAnimationFrame(tick);
    // A page the player is not on draws late without the game being slow.
    if (!document.hasFocus() || document.visibilityState !== "visible") {
      previous = null;
      return;
    }
    const gap = previous === null ? null : now - previous;
    previous = now;
    if (gap === null || gap >= STALL_MS) {
      if (gap !== null) emit({ type: "stall", ms: Math.round(gap) });
      windowStart = now;
      frames = 0;
      return;
    }
    frames += 1;
    if (now - windowStart < FRAME_WINDOW_MS) return;
    const fps = Math.round((frames * 1_000) / (now - windowStart));
    if (fps < SLOW_FPS) emit({ type: "slow", fps });
    windowStart = now;
    frames = 0;
  };
  frame = window.requestAnimationFrame(tick);

  window.addEventListener("keydown", keyDown, true);
  window.addEventListener("keyup", keyUp, true);
  window.addEventListener("pointerdown", pointerDown, true);
  window.addEventListener("pointerup", pointerUp, true);
  window.addEventListener("pointercancel", pointerUp, true);
  window.addEventListener("focusin", focusChanged, true);
  window.addEventListener("focusout", focusChanged, true);
  window.addEventListener("blur", releaseAll);
  reportPrivate();

  return () => {
    releaseAll();
    window.cancelAnimationFrame(frame);
    window.clearTimeout(focusTimer);
    window.removeEventListener("keydown", keyDown, true);
    window.removeEventListener("keyup", keyUp, true);
    window.removeEventListener("pointerdown", pointerDown, true);
    window.removeEventListener("pointerup", pointerUp, true);
    window.removeEventListener("pointercancel", pointerUp, true);
    window.removeEventListener("focusin", focusChanged, true);
    window.removeEventListener("focusout", focusChanged, true);
    window.removeEventListener("blur", releaseAll);
  };
}
