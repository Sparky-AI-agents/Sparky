/**
 * A browser keeps a click's user activation for about this long and shares it across the frame
 * boundary, so a longer wait between sends stops one click from sending twice.
 */
export const HTML_APP_SEND_INTERVAL_MS = 5_000;

const lastHostInput = new WeakMap<Window, { readonly at: number; readonly pointer: boolean }>();
const lastSentAt = new Map<string, number>();

/**
 * Notes input that lands in Sparky itself. It activates this window just as a click in the app
 * does, so an app that takes focus by script could otherwise pass it off as its own.
 */
export function watchHostInput(view: Window) {
  if (lastHostInput.has(view)) return;
  // Input from before the first app mounted was not seen, so assume there was some.
  lastHostInput.set(view, { at: Date.now(), pointer: false });
  const note = (event: Event) => {
    if (event.isTrusted) {
      lastHostInput.set(view, { at: Date.now(), pointer: event.type === "pointerdown" });
    }
  };
  view.addEventListener("keydown", note, { capture: true, passive: true });
  view.addEventListener("pointerdown", note, { capture: true, passive: true });
}

/** Whether the app may send now. Call only once the frame has focus and the window is active. */
export function claimHtmlAppSend(appKey: string, frame: HTMLIFrameElement, view: Window): boolean {
  const now = Date.now();
  const input = lastHostInput.get(view);
  const activatedByHost =
    input !== undefined &&
    now - input.at < HTML_APP_SEND_INTERVAL_MS &&
    // After a click in Sparky, a pointer now over the app has moved there to click it.
    !(input.pointer && frame.matches(":hover"));
  if (activatedByHost || now - (lastSentAt.get(appKey) ?? 0) < HTML_APP_SEND_INTERVAL_MS) {
    return false;
  }
  lastSentAt.set(appKey, now);
  return true;
}
