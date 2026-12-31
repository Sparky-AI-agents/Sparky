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
  progressLine,
  shortAnswer,
  splitFirstStop,
  stops,
  waitAfter,
} from "./voiceRules";

const TASK_LIMIT_MS = 4 * 60_000;
const STILL_WORKING_MS = 60_000;
/** A new thread after this many tasks, so old errors do not carry on forever. */
const TASKS_PER_THREAD = 20;
const MEMORY_EXCHANGES = 3;
/** After a "-" answer, the words are carried into the next message for this long. */
const HELD_MS = 15_000;
const CLOSE_AFTER_ANSWER_MS = 1_500;
const CLOSE_WORDS = /^\W*(okay\W+|now\W+)*(close|quit|exit) (the )?sky ?d[io]ve\W*$/i;
const PAUSE_WORDS =
  /^\W*(okay\W+|now\W+|sky ?d[io]ve\W+)*((stop|pause) (listening|sky ?d[io]ve)\W*)+$/i;
const CLEAR_WORDS =
  /^\W*(okay\W+|now\W+)*(clear|remove|delete) (all |the |that |those |these )?(notes?|text|drawings?|marks?|lines?)( (on )?(the )?screen)?\W*$/i;

type SkyDoveStatus = "idle" | "working" | "done" | "error";

export interface SkyDoveState {
  readonly open: boolean;
  readonly mic: boolean;
  readonly status: SkyDoveStatus;
  /** The thread this bar session created; null until it creates one, when the settings name it. */
  readonly threadId: ThreadId | null;
  /** What the bar says for this status; null shows the idle line. */
  readonly line: string | Msg | null;
}

/** What the host provides, so this module needs no React and no router. */
interface SkyDoveDeps {
  readonly threadId: ThreadId | null;
  readonly newThreadId: () => ThreadId;
  /**
   * Starts a turn, or steers the running one. `create` is true for the first task of a thread, which
   * also creates the thread. False when the app could not send it.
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
  /** Settles a thread SkyDove created, so the sidebar does not fill up. Never deletes one. */
  readonly settle: (threadId: ThreadId) => void;
  readonly capture: () => Promise<SkyDoveTaskContext>;
  readonly setSession: (session: SkyDoveSession) => void;
  readonly note: (note: { readonly text: string; readonly big: boolean } | null) => void;
  readonly startMic: () => Promise<boolean>;
  readonly stopMic: () => void;
  readonly voice: boolean;
  readonly listenOnOpen: boolean;
  readonly newMessageId: () => MessageId;
  readonly halt: () => void;
  /** The full guide, sent with the first message of each new thread. */
  readonly guide: string;
  /** The user's own instructions and remembered rules, sent with the other messages. */
  readonly standing: string;
  /** Whether the user has agreed to SkyDove. Nothing opens before they do. */
  readonly accepted: boolean;
  /** Sends the user to the page where they agree. */
  readonly needsConsent: () => void;
}

let deps: SkyDoveDeps | null = null;
let state: SkyDoveState = { open: false, mic: false, status: "idle", threadId: null, line: null };
const listeners = new Set<() => void>();
let messageIds: string[] = [];
let pending: { readonly timers: Array<ReturnType<typeof setTimeout>> } | null = null;
/** Counts the tasks: a stop or a new task moves it on, so a late step of an old task does nothing. */
let taskSeq = 0;
/** The first send of the running task, until it lands. A message that steers waits for it. */
let launch: Promise<void> | null = null;
/** The thread this session created. Until it creates one, the settings name the thread. */
let activeThread: ThreadId | null = null;
/** The next task starts a new thread: the bar has just opened. */
let freshThread = true;
let tasksInThread = 0;
/** What the user said and the short answer, for the next thread. Kept while the bar is open. */
let exchanges: Array<{ readonly said: string; readonly answer: string }> = [];
/** The words of the task that runs, with what was said to steer it. */
let taskWords = "";
let held: { readonly text: string; readonly at: number } | null = null;
/** A pause or close the agent asked for, which waits for the answer. */
let afterAnswer: "pause" | "close" | null = null;
let afterTimer: ReturnType<typeof setTimeout> | undefined;
/** When the bar's line last showed the model's words, or the task began. */
let lineAt = 0;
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

/** Ends the task, then does what the agent asked for once its answer is in. */
function complete(status: SkyDoveStatus, line: string | Msg) {
  finish(status, line);
  const action = afterAnswer;
  afterAnswer = null;
  if (action === "pause") void setMic(false);
  if (action === "close") {
    afterTimer = setTimeout(() => void closeBar(), CLOSE_AFTER_ANSWER_MS);
  }
}

function cancelAfterAnswer() {
  afterAnswer = null;
  clearTimeout(afterTimer);
  afterTimer = undefined;
}

/** The thread the session uses now: the one it created, or the one the settings name. */
function currentThread(): ThreadId | null {
  return activeThread ?? deps?.threadId ?? null;
}

/** The user message whose run SkyDove is waiting on, so the host can read that run's outcome. */
export function awaitedMessageId(): MessageId | null {
  return awaiting;
}

/** The messages the bar sent in this session, which the desktop accepts steering from. */
export function sessionMessageIds(): readonly string[] {
  return messageIds;
}

/** Tells the desktop app which thread may use the screen, and which of its messages may steer it. */
function publish(open: boolean) {
  const threadId = currentThread();
  if (!deps || threadId === null) return;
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
  freshThread = true;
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
  exchanges = [];
  held = null;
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

/** The agent asked for a pause or a close: it happens once the answer is in, or at once when idle. */
export function requestAfterAnswer(action: "pause" | "close") {
  if (state.status === "working") {
    afterAnswer = action;
    return;
  }
  if (action === "pause") void setMic(false);
  else void closeBar();
}

/** Stops the running turn at once, and the screen work with it. */
export function stopCurrentTurn() {
  if (!deps) return;
  taskSeq += 1;
  const threadId = currentThread();
  if (threadId !== null && state.status === "working") deps.interrupt(threadId);
  deps.halt();
  stoppedAt = Date.now();
  cancelAfterAnswer();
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
  if (CLEAR_WORDS.test(heard)) return void deps?.note(null);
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

/** Shows the model's short words before a tool call, while a task runs. The bar keeps the last line otherwise. */
export function showProgress(text: string) {
  if (state.status !== "working") return;
  lineAt = Date.now();
  const line = progressLine(text);
  if (line !== null && line !== state.line) update({ line });
}

/** Says "Still working" after a minute with no new words from the model. */
function stillWorking(task: number) {
  if (task !== taskSeq) return;
  const quiet = STILL_WORKING_MS - (Date.now() - lineAt);
  if (quiet > 0) {
    pending?.timers.push(setTimeout(() => stillWorking(task), quiet));
    return;
  }
  update({ line: msg("Still working. Press stop to end it") });
}

/** Sends a task, or steers the one that runs. */
async function submit(text: string): Promise<void> {
  if (!deps) return;
  const clean = text.trim();
  if (!clean) return;
  if (state.status === "working") return steer(clean);
  const task = ++taskSeq;
  pending = { timers: [] };
  cancelAfterAnswer();
  const fragment = held !== null && Date.now() - held.at <= HELD_MS ? held.text : null;
  held = null;
  const said = fragment === null ? clean : `They began with: "${fragment}". Then they said: ${clean}`;
  taskWords = said;
  lineAt = Date.now();
  update({ status: "working", line: msg("Looking at the screen") });
  pending.timers.push(
    setTimeout(() => stillWorking(task), STILL_WORKING_MS),
    setTimeout(() => {
      if (task !== taskSeq) return;
      stopCurrentTurn();
      finish("error", msg("No answer in 4 minutes, so it stopped"));
    }, TASK_LIMIT_MS),
  );
  launch = start(task, said);
  await launch;
}

async function start(task: number, said: string): Promise<void> {
  if (!deps) return;
  const context = await deps.capture();
  // A stop said or pressed while the screen was read ends the task before it is sent.
  if (task !== taskSeq || !deps) return;
  const previous = currentThread();
  const rotate = previous === null || freshThread || tasksInThread >= TASKS_PER_THREAD;
  const threadId = previous === null || rotate ? deps.newThreadId() : previous;
  const before = activeThread;
  const messageId = deps.newMessageId();
  activeThread = threadId;
  update({ threadId });
  awaiting = messageId;
  messageIds = [...messageIds, messageId].slice(-20);
  // The desktop must know the message before the turn starts, or the screen tools refuse it.
  deps.setSession({ threadId, open: true, messageIds });
  const memory =
    rotate && exchanges.length > 0
      ? `Said before:\n${exchanges
          .map((exchange) => `- The user said: ${exchange.said}\n  You answered: ${exchange.answer}`)
          .join("\n")}\n\n`
      : "";
  const text = `${memory}The user said: ${said}\n\n${context.text}\n\n${rotate ? deps.guide : deps.standing}`;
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
    create: rotate,
    messageId,
    text: `${text}\n\n${ANSWER_LIMIT}`,
    image,
    steer: false,
  });
  if (!sent) {
    if (rotate) {
      activeThread = before;
      update({ threadId: before });
      publish(true);
    }
    if (task === taskSeq) finish("error", msg("The message could not be sent"));
    return;
  }
  if (rotate) {
    freshThread = false;
    tasksInThread = 0;
    if (previous !== null && previous !== threadId) deps.settle(previous);
  }
  tasksInThread += 1;
  if (task !== taskSeq) {
    // Stopped while it was sent: the turn that just started is interrupted at once.
    deps.interrupt(threadId);
  }
}

async function steer(clean: string): Promise<void> {
  await launch;
  if (state.status !== "working" || !deps) return submit(clean);
  const threadId = currentThread();
  if (threadId === null) return;
  taskWords = `${taskWords} ${clean}`;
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
  if (answer === "-") held = { text: taskWords, at: Date.now() };
  if (!answer || answer === "-") return complete("done", msg("Done"));
  exchanges = [...exchanges, { said: taskWords, answer }].slice(-MEMORY_EXCHANGES);
  deps.note({ text: answer, big: answer.length < 90 });
  complete("done", msg("Done"));
}

/** The run ended without an answer, so the task ends with a short reason. */
export function failed(line: string | Msg) {
  if (!deps || !pending) return;
  complete("error", line);
}
