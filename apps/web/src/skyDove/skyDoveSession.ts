// The SkyDove session in the app: what the bar shows, what each task sends, and when it stops.
// The host (SkyDoveHost) registers the things it needs; nothing here renders.
import { useSyncExternalStore } from "react";

import type {
  SkyDoveSession,
  SkyDoveTaskContext,
  ThreadId,
  UploadChatImageAttachment,
  MessageId,
} from "@sparky/contracts";

import {
  ANSWER_LIMIT,
  isStopLeftover,
  meant,
  shortAnswer,
  splitFirstStop,
  stops,
  waitAfter,
} from "./voiceRules";

const TASK_LIMIT_MS = 4 * 60_000;
const STILL_WORKING_MS = 60_000;
const CLOSE_WORDS = /^\W*(okay\W+|now\W+)*(close|quit|exit) (the )?sky ?d[io]ve\W*$/i;
const PAUSE_WORDS = /^\W*(okay\W+|now\W+|sky ?d[io]ve\W+)*((stop|pause) (listening|sky ?d[io]ve)\W*)+$/i;

export type SkyDoveStatus = "idle" | "working" | "done" | "error";

export interface SkyDoveState {
  readonly open: boolean;
  readonly mic: boolean;
  readonly status: SkyDoveStatus;
  /** What the bar shows, in a few words. */
  readonly line: string;
}

/** What the host provides, so this module needs no React and no router. */
export interface SkyDoveDeps {
  readonly threadId: ThreadId | null;
  readonly newThreadId: () => ThreadId;
  /**
   * Starts a turn, or steers the running one. `create` is true for the first task, which also
   * creates the thread. False when the app could not send it.
   */
  readonly send: (input: {
    readonly threadId: ThreadId;
    readonly create: boolean;
    readonly messageId: MessageId;
    readonly text: string;
    readonly image: UploadChatImageAttachment | null;
    readonly steer: boolean;
  }) => Promise<boolean>;
  readonly interrupt: (threadId: ThreadId) => void;
  readonly capture: () => Promise<SkyDoveTaskContext>;
  readonly setSession: (session: SkyDoveSession) => void;
  readonly note: (note: { readonly text: string; readonly big: boolean } | null) => void;
  readonly startMic: () => Promise<boolean>;
  readonly stopMic: () => void;
  readonly voice: boolean;
  readonly listenOnOpen: boolean;
  readonly newMessageId: () => MessageId;
  readonly halt: () => void;
}

let deps: SkyDoveDeps | null = null;
let state: SkyDoveState = { open: false, mic: false, status: "idle", line: "" };
const listeners = new Set<() => void>();
let messageIds: string[] = [];
let pending: { readonly messageId: MessageId; readonly timers: Array<ReturnType<typeof setTimeout>> } | null = null;
let utterance: { text: string; timer: ReturnType<typeof setTimeout> | undefined } | null = null;
let stoppedAt = 0;

function update(patch: Partial<SkyDoveState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export function useSkyDoveState(): SkyDoveState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

/** The host calls this on every render, so the session always has the current thread and settings. */
export function registerSkyDove(next: SkyDoveDeps) {
  deps = next;
}

export function getSkyDoveState(): SkyDoveState {
  return state;
}

function clearTimers() {
  for (const timer of pending?.timers ?? []) clearTimeout(timer);
  pending = null;
}

function finish(status: SkyDoveStatus, line: string) {
  clearTimers();
  update({ status, line });
}

/** Tells the desktop app which thread may use the screen, and which of its messages may steer it. */
function publish(open: boolean) {
  if (!deps) return;
  const threadId = deps.threadId;
  if (threadId === null) return;
  deps.setSession({ threadId, open, messageIds: open ? messageIds : [] });
}

export function openBar() {
  if (!deps) return;
  update({ open: true, line: state.line || "Ready" });
  publish(true);
  if (deps.listenOnOpen && deps.voice) void setMic(true);
}

export async function closeBar() {
  if (!deps) return;
  stopCurrentTurn();
  await setMic(false);
  update({ open: false, status: "idle", line: "" });
  deps.note(null);
  publish(false);
  deps.halt();
}

export async function setMic(on: boolean) {
  if (!deps) return;
  if (on === state.mic) return;
  if (on) {
    update({ mic: await deps.startMic() });
  } else {
    deps.stopMic();
    update({ mic: false });
  }
}

/** Stops the running turn at once, and the screen work with it. */
export function stopCurrentTurn() {
  if (!deps) return;
  const threadId = deps.threadId;
  if (threadId !== null && state.status === "working") deps.interrupt(threadId);
  deps.halt();
  stoppedAt = Date.now();
  finish("idle", "Stopped");
}

/** A piece of speech or typed text. Speech waits for the end of a sentence before it is sent. */
export function hear(text: string, spoken: boolean) {
  if (!deps) return;
  if (!spoken) return void submit(text);
  if (utterance) clearTimeout(utterance.timer);
  const joined = utterance ? `${utterance.text} ${text}` : text;
  utterance = {
    text: joined,
    timer: setTimeout(() => {
      const heard = utterance?.text ?? "";
      utterance = null;
      void act(heard);
    }, waitAfter(text)),
  };
}

async function act(heard: string) {
  if (CLOSE_WORDS.test(heard)) return void closeBar();
  if (PAUSE_WORDS.test(heard)) return void setMic(false);
  if (stops(heard)) return stopCurrentTurn();
  // Leftovers of a stop, cut in two, are not tasks.
  if (Date.now() - stoppedAt < 3_000 && isStopLeftover(heard)) return;
  if (state.status === "working") {
    const cut = splitFirstStop(heard);
    if (cut.stop) {
      stopCurrentTurn();
      if (cut.rest.trim()) await submit(cut.rest.trim());
      return;
    }
  }
  await submit(heard);
}

/** Sends a task, or steers the one that runs. */
export async function submit(text: string) {
  if (!deps) return;
  const clean = text.trim();
  if (!clean) return;
  const steer = state.status === "working";
  const context = steer ? null : await deps.capture();
  const create = deps.threadId === null;
  const threadId = deps.threadId ?? deps.newThreadId();
  const messageId = deps.newMessageId();
  messageIds = [...messageIds, messageId].slice(-20);
  // The desktop must know the message before the turn starts, or the screen tools refuse it.
  deps.setSession({ threadId, open: true, messageIds });
  const body = steer
    ? `The user said this while you work: ${clean}\n\nIt belongs to what you are doing now, so change course from your next step on. Do not start over or repeat what is done. If it was not meant for you, answer only: -`
    : `The user said: ${clean}\n\n${context?.text ?? ""}`;
  const image = context?.image
    ? {
        type: "image" as const,
        name: "screen.jpg",
        mimeType: context.image.mimeType,
        sizeBytes: Math.floor((context.image.data.length * 3) / 4),
        dataUrl: `data:${context.image.mimeType};base64,${context.image.data}`,
      }
    : null;
  const sent = await deps.send({ threadId, create, messageId, text: `${body}\n\n${ANSWER_LIMIT}`, image, steer });
  if (!sent) return finish("error", "The message could not be sent");
  if (!steer) {
    clearTimers();
    pending = {
      messageId,
      timers: [
        setTimeout(() => update({ line: "Still working. Press stop to end it" }), STILL_WORKING_MS),
        setTimeout(() => {
          stopCurrentTurn();
          finish("error", "No answer in 4 minutes, so it stopped");
        }, TASK_LIMIT_MS),
      ],
    };
    update({ status: "working", line: "Looking at the screen" });
  }
}

/** The thread's newest answer, once the turn that asked has ended. The host calls this. */
export function answered(text: string) {
  if (!deps || !pending) return;
  const answer = shortAnswer(meant(text));
  clearTimers();
  if (!answer || answer === "-") return finish("done", "Done");
  deps.note({ text: answer, big: answer.length < 90 });
  finish("done", "Done");
}

/** A line of progress from the thread, shown while a turn works. */
export function progress(line: string) {
  if (state.status === "working" && line) update({ line: line.slice(0, 60) });
}
