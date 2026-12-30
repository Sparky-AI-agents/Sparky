/**
 * The one game mode session of this app window. The desktop keeps the log; this holds what the
 * page owns (the microphone and a program window's video) and what the bar shows.
 */
import type {
  DesktopGameModeEvent,
  DesktopGameModeSummary,
  DesktopGameModeTarget,
  ScopedThreadRef,
} from "@sparky/contracts";
import { create } from "zustand";

import { startSpeechCapture, type Transcribe } from "./speechCapture";
import { openWindowFrames } from "./windowFrames";

/** Waiting longer for the last transcripts would leave the player stuck on the summary. */
const TRANSCRIPT_WAIT_MS = 30_000;

export type GameModeState =
  | { readonly phase: "idle" }
  | { readonly phase: "setup"; readonly threadRef: ScopedThreadRef; readonly tabId: string }
  | { readonly phase: "starting"; readonly threadRef: ScopedThreadRef }
  | {
      readonly phase: "recording";
      readonly threadRef: ScopedThreadRef;
      readonly startedAt: number;
      /** Whether the mark shortcut could be registered. */
      readonly shortcut: boolean;
      readonly marks: number;
      readonly microphone: "off" | "opening" | "on";
    }
  | { readonly phase: "finishing"; readonly threadRef: ScopedThreadRef }
  | {
      readonly phase: "review";
      readonly threadRef: ScopedThreadRef;
      readonly summary: DesktopGameModeSummary;
    };

export const useGameModeStore = create<{ readonly session: GameModeState }>(() => ({
  session: { phase: "idle" },
}));

const current = () => useGameModeStore.getState().session;
const show = (session: GameModeState) => useGameModeStore.setState({ session });
const bridge = () => window.desktopBridge?.gameMode;

let speech: Awaited<ReturnType<typeof startSpeechCapture>> | null = null;
let frames: Awaited<ReturnType<typeof openWindowFrames>> | null = null;
/** Captures that are off but still transcribing. */
let draining: Promise<void>[] = [];
let unsubscribe: (() => void) | null = null;
let startedAt = 0;
/** The tab can close before `start` has answered. */
let endedEarly = false;

export function openGameModeSetup(threadRef: ScopedThreadRef, tabId: string) {
  if (bridge() && current().phase === "idle") show({ phase: "setup", threadRef, tabId });
}

export function cancelGameModeSetup() {
  if (current().phase === "setup") show({ phase: "idle" });
}

function releaseCapture() {
  if (speech) draining.push(speech.stop());
  speech = null;
  frames?.stop();
  frames = null;
}

function handleEvent(event: DesktopGameModeEvent) {
  const session = current();
  switch (event.type) {
    case "ended":
      if (session.phase === "starting") endedEarly = true;
      else void stopGameMode();
      return;
    case "marked":
      if (session.phase === "recording") show({ ...session, marks: event.marks });
      return;
    case "picture-wanted":
      void frames?.capture().then((data) => {
        if (data) return bridge()?.addPicture(event.requestId, data);
      });
      return;
  }
}

/** Rejects when nothing could be recorded; the microphone alone failing does not. */
export async function startGameMode(input: {
  readonly threadRef: ScopedThreadRef;
  readonly target: DesktopGameModeTarget;
  readonly transcribe: Transcribe | null;
  readonly onVoiceError: () => void;
}) {
  const gameMode = bridge();
  if (!gameMode || current().phase !== "setup") return;
  show({ phase: "starting", threadRef: input.threadRef });
  draining = [];
  endedEarly = false;
  try {
    if (input.target.kind === "window") {
      frames = await openWindowFrames(input.target.sourceId, () => void stopGameMode());
    }
    unsubscribe = gameMode.onEvent(handleEvent);
    const started = await gameMode.start(input.target);
    startedAt = started.startedAt;
    show({
      phase: "recording",
      threadRef: input.threadRef,
      startedAt,
      shortcut: started.shortcut,
      marks: 0,
      microphone: "off",
    });
  } catch (error) {
    releaseCapture();
    unsubscribe?.();
    unsubscribe = null;
    show({ phase: "idle" });
    throw error;
  }
  if (endedEarly) await stopGameMode();
  else if (input.transcribe) await setGameModeMicrophone(input.transcribe, input.onVoiceError);
}

/** `null` turns the microphone off. */
export async function setGameModeMicrophone(
  transcribe: Transcribe | null,
  onVoiceError: () => void,
) {
  const session = current();
  const gameMode = bridge();
  if (!gameMode || session.phase !== "recording" || session.microphone === "opening") return;
  if (!transcribe) {
    if (speech) draining.push(speech.stop());
    speech = null;
    show({ ...session, microphone: "off" });
    await gameMode.setMicrophone(false);
    return;
  }
  show({ ...session, microphone: "opening" });
  const recordedFrom = startedAt;
  let failed = false;
  const fail = () => {
    // One notice per microphone: every utterance of a broken destination would fail alike.
    if (!failed) onVoiceError();
    failed = true;
  };
  const capture = await startSpeechCapture({
    transcribe,
    onText: (spokenAt, text) => {
      // A transcript that outlived its session belongs to no log.
      if (startedAt === recordedFrom) {
        void gameMode.addSpeech(spokenAt - recordedFrom, text.slice(0, 4_000));
      }
    },
    onError: fail,
  }).catch(() => null);
  const latest = current();
  // Stop may have been pressed while the permission prompt was open.
  if (latest.phase !== "recording" || latest.startedAt !== recordedFrom) {
    void capture?.stop();
    return;
  }
  speech = capture;
  show({ ...latest, microphone: capture ? "on" : "off" });
  if (capture) await gameMode.setMicrophone(true);
  else fail();
}

export async function markGameMode() {
  await bridge()?.mark();
}

export async function stopGameMode() {
  const session = current();
  const gameMode = bridge();
  if (!gameMode || session.phase !== "recording") return;
  show({ phase: "finishing", threadRef: session.threadRef });
  // The microphone goes first, before anything that could be slow.
  releaseCapture();
  const summary = await gameMode.stop().catch(() => null);
  await Promise.race([
    Promise.allSettled(draining),
    new Promise((resolve) => window.setTimeout(resolve, TRANSCRIPT_WAIT_MS)),
  ]);
  draining = [];
  unsubscribe?.();
  unsubscribe = null;
  show(summary ? { phase: "review", threadRef: session.threadRef, summary } : { phase: "idle" });
}

/** `keep` once the message has the session; otherwise nothing of it remains. */
export async function closeGameMode(keep: boolean) {
  if (current().phase !== "review") return;
  show({ phase: "idle" });
  startedAt = 0;
  await bridge()?.close(keep);
}
