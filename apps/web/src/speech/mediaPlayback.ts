import { useSyncExternalStore } from "react";

// Pauses and resumes run one at a time, so a resume never overtakes the pause it undoes.
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task);
  queue = next.catch(() => undefined);
  return next;
}

const noop = () => {};

/**
 * Pauses what this computer is playing and returns the function that resumes exactly that.
 * It never waits for the pause, so recording starts at the same moment. Failures are ignored.
 */
export function pauseMediaForDictation(): () => void {
  const playback = window.desktopBridge?.mediaPlayback;
  if (!playback) return noop;
  const token = inOrder(() => playback.pause()).catch(() => null);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    void inOrder(async () => {
      const id = await token;
      if (id !== null) await playback.resume(id);
    }).catch(() => undefined);
  };
}

// The desktop app says whether this computer can pause media; a browser tab never can.
let supported = false;
let probing: Promise<void> | undefined;
const listeners = new Set<() => void>();

function probe() {
  if (probing) return;
  const playback = window.desktopBridge?.mediaPlayback;
  if (!playback) return;
  probing = playback
    .available()
    .catch(() => false)
    .then((value) => {
      supported = value;
      listeners.forEach((notify) => notify());
    })
    .finally(() => {
      probing = undefined;
    });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  probe();
  return () => {
    listeners.delete(listener);
  };
}

export function useMediaPauseSupported(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => supported,
    () => false,
  );
}
