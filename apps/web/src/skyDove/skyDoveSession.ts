// The SkyDove session in the app: what the bar shows, what each task sends, and when it stops.
// The host (SkyDoveHost) registers the things it needs; nothing here renders.
import { msg, type Msg } from "gt-react";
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
const PAUSE_WORDS =
  /^\W*(okay\W+|now\W+|sky ?d[io]ve\W+)*((stop|pause) (listening|sky ?d[io]ve)\W*)+$/i;

type SkyDoveStatus = "idle" | "working" | "done" | "error";

export interface SkyDoveState {
  readonly open: boolean;
  readonly mic: boolean;
  readonly status: SkyDoveStatus;
  /** What the bar shows, in a few words. */
  /** What the bar says for this status; null shows the idle line. */
  readonly line: string | Msg | null;
}

/** What the host provides, so this module needs no React and no router. */
interface SkyDoveDeps {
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
  /** The rules and extra instructions the user set, with the guide. Sent with each new task. */
  readonly guide: string;
  /** Whether the user has agreed to SkyDove. Nothing opens before they do. */
  readonly accepted: boolean;
  /** Sends the user to the page where they agree. */
  readonly needsConsent: () => void;
}

let deps: SkyDoveDeps | null = null;
let state: SkyDoveState = { open: false, mic: false, status: "idle", line: null };
const listeners = new Set<() => void>();
let messageIds: string[] = [];
let pending: { readonly timers: Array<ReturnType<typeof setTimeout>> } | null = null;
/** Counts the tasks: a stop or a new task moves it on, so a late step of an old task does nothing. */
let taskSeq = 0;
/** The first send of the running task, until it lands. A message that steers waits for it. */
let launch: Promise<void> | null = null;
/** The thread this session created, until the settings know its id. */
let createdThread: ThreadId | null = null;
let utterance: { text: string; timer: ReturnType<typeof setTimeout> | undefined } | null = null;
let stoppedAt = 0;
let textBoxRequested = false;
/** The user message of the task that is waiting for its answer. */
let awaiting: MessageId | null = null;
let focusTextBox: (() => void) | null = null;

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

function finish(status: SkyDoveStatus, line: string | Msg | null) {
  clearTimers();
  awaiting = null;
  update({ status, line });
}

/** The user message whose run SkyDove is waiting on, so the host can read that run's outcome. */
export function awaitedMessageId(): MessageId | null {
  return awaiting;
}

/** Tells the desktop app which thread may use the screen, and which of its messages may steer it. */
function publish(open: boolean) {
  if (!deps) return;
  const threadId = deps.threadId;
  if (threadId === null) return;
  deps.setSession({ threadId, open, messageIds: open ? messageIds : [] });
}

/** The bar calls this once it is up, so the text box is focused from its own document. */
export function registerTextBoxFocus(focus: (() => void) | null) {
  focusTextBox = focus;
}

/** True once when a text box was asked for before the bar opened. The host calls this when the bar mounts. */
export function takeTextBoxRequest(): boolean {
  const requested = textBoxRequested;
  textBoxRequested = false;
  return requested;
}

/** Opens the bar with its text box ready, or moves the keyboard to the text box when the bar is open. */
export function openSkyDoveTextBox() {
  if (!deps) return;
  if (!deps.accepted) return deps.needsConsent();
  if (!state.open) {
    textBoxRequested = true;
    openBar();
    return;
  }
  focusTextBox?.();
}

export function openBar() {
  if (!deps) return;
  update({ open: true, line: state.line ?? msg("Ready") });
  publish(true);
  if (deps.listenOnOpen && deps.voice) void setMic(true);
}

export async function closeBar() {
  if (!deps) return;
  stopCurrentTurn();
  await setMic(false);
  update({ open: false, status: "idle", line: null });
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
  taskSeq += 1;
  const threadId = createdThread ?? deps.threadId;
  if (threadId !== null && state.status === "working") deps.interrupt(threadId);
  deps.halt();
  stoppedAt = Date.now();
  finish("idle", msg("Stopped"));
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
async function submit(text: string): Promise<void> {
  if (!deps) return;
  const clean = text.trim();
  if (!clean) return;
  if (state.status === "working") return steer(clean);
  const task = ++taskSeq;
  pending = { timers: [] };
  update({ status: "working", line: msg("Looking at the screen") });
  pending.timers.push(
    setTimeout(() => {
      if (task === taskSeq) update({ line: msg("Still working. Press stop to end it") });
    }, STILL_WORKING_MS),
    setTimeout(() => {
      if (task !== taskSeq) return;
      stopCurrentTurn();
      finish("error", msg("No answer in 4 minutes, so it stopped"));
    }, TASK_LIMIT_MS),
  );
  launch = start(task, clean);
  await launch;
}

async function start(task: number, clean: string): Promise<void> {
  if (!deps) return;
  const context = await deps.capture();
  // A stop said or pressed while the screen was read ends the task before it is sent.
  if (task !== taskSeq || !deps) return;
  const create = deps.threadId === null && createdThread === null;
  const threadId = deps.threadId ?? createdThread ?? deps.newThreadId();
  createdThread = threadId;
  const messageId = deps.newMessageId();
  awaiting = messageId;
  messageIds = [...messageIds, messageId].slice(-20);
  // The desktop must know the message before the turn starts, or the screen tools refuse it.
  deps.setSession({ threadId, open: true, messageIds });
  const text = `The user said: ${clean}\n\n${context.text}\n\n${deps.guide}`;
  const image = context.image
    ? {
        type: "image" as const,
        name: "screen.jpg",
        mimeType: context.image.mimeType,
        sizeBytes: Math.floor((context.image.data.length * 3) / 4),
        dataUrl: `data:${context.image.mimeType};base64,${context.image.data}`,
      }
    : null;
  const sent = await deps.send({
    threadId,
    create,
    messageId,
    text: `${text}\n\n${ANSWER_LIMIT}`,
    image,
    steer: false,
  });
  if (task !== taskSeq) {
    // Stopped while it was sent: the turn that just started is interrupted at once.
    if (sent) deps.interrupt(threadId);
    return;
  }
  if (!sent) {
    if (create) createdThread = null;
    finish("error", msg("The message could not be sent"));
  }
}

async function steer(clean: string): Promise<void> {
  await launch;
  if (state.status !== "working" || !deps) return submit(clean);
  const threadId = createdThread ?? deps.threadId;
  if (threadId === null) return;
  const messageId = deps.newMessageId();
  messageIds = [...messageIds, messageId].slice(-20);
  deps.setSession({ threadId, open: true, messageIds });
  const text = `The user said this while you work: ${clean}\n\nIt belongs to what you are doing now, so change course from your next step on. Do not start over or repeat what is done. If it was not meant for you, answer only: -\n\n${ANSWER_LIMIT}`;
  await deps.send({ threadId, create: false, messageId, text, image: null, steer: true });
}

/** The thread's newest answer, once the turn that asked has ended. The host calls this. */
export function answered(text: string) {
  if (!deps || !pending) return;
  const answer = shortAnswer(meant(text));
  if (!answer || answer === "-") return finish("done", msg("Done"));
  deps.note({ text: answer, big: answer.length < 90 });
  finish("done", msg("Done"));
}

/** The run ended without an answer, so the task ends with a short reason. */
export function failed(line: string | Msg) {
  if (!deps || !pending) return;
  finish("error", line);
}
