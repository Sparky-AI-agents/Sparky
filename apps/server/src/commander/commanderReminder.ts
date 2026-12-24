import type {
  MessageId,
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  RunId,
} from "@sparky/contracts";
import * as DateTime from "effect/DateTime";

export const COMMANDER_WAKE_MESSAGE_PREFIX = "message:commander-wake:";
export const COMMANDER_REMINDER_MESSAGE_PREFIX = "message:commander-reminder:";

export type CommanderReminderMessage = Pick<
  OrchestrationV2ConversationMessage,
  "id" | "role" | "createdBy" | "createdAt" | "runId" | "sentToUser" | "text"
>;

export type CommanderRunEndAction =
  | { readonly type: "none" }
  /** The user's latest message got no `commander_send` reply: start one follow-up turn. */
  | { readonly type: "remind"; readonly userMessageId: MessageId }
  /** The follow-up turn also sent nothing: show its last assistant text as a message. */
  | { readonly type: "send-last-text"; readonly runId: RunId; readonly text: string };

const NONE: CommanderRunEndAction = { type: "none" };

const after = (
  message: Pick<CommanderReminderMessage, "createdAt">,
  than: Pick<CommanderReminderMessage, "createdAt">,
) => DateTime.toEpochMillis(message.createdAt) > DateTime.toEpochMillis(than.createdAt);

/** The last assistant text the run wrote that is not already sent to the user, or null. */
const lastUnsentText = (messages: ReadonlyArray<CommanderReminderMessage>, runId: RunId) => {
  let found: CommanderReminderMessage | undefined;
  for (const message of messages) {
    if (message.role !== "assistant" || message.sentToUser === true) continue;
    if (message.runId !== runId || message.text.trim() === "") continue;
    if (found === undefined || after(message, found)) found = message;
  }
  return found?.text ?? null;
};

/**
 * What to do when a Commander run ends. Only a normal end counts: failed, interrupted and
 * cancelled runs, and runs a wake-up started, never remind. `messages` is the Commander's recent
 * messages; `otherRunsActive` says another run of the Commander is still running or queued.
 */
export function commanderRunEndAction(input: {
  readonly run: Pick<OrchestrationV2Run, "id" | "status" | "userMessageId">;
  readonly messages: ReadonlyArray<CommanderReminderMessage>;
  readonly otherRunsActive: boolean;
}): CommanderRunEndAction {
  const { run, messages } = input;
  if (run.status !== "completed") return NONE;
  if (run.userMessageId.startsWith(COMMANDER_WAKE_MESSAGE_PREFIX)) return NONE;

  if (run.userMessageId.startsWith(COMMANDER_REMINDER_MESSAGE_PREFIX)) {
    const reminder = messages.find((message) => message.id === run.userMessageId);
    if (reminder === undefined) return NONE;
    const sent = messages.some(
      (message) => message.sentToUser === true && after(message, reminder),
    );
    if (sent) return NONE;
    const text = lastUnsentText(messages, run.id);
    return text === null ? NONE : { type: "send-last-text", runId: run.id, text };
  }

  if (input.otherRunsActive) return NONE;
  let latest: CommanderReminderMessage | undefined;
  for (const message of messages) {
    if (message.role !== "user" || message.createdBy !== "user") continue;
    if (latest === undefined || after(message, latest)) latest = message;
  }
  if (latest === undefined) return NONE;
  const newest = latest;
  const answered = messages.some(
    (message) => message.sentToUser === true && after(message, newest),
  );
  return answered ? NONE : { type: "remind", userMessageId: newest.id };
}

export const COMMANDER_REMINDER_TEXT =
  "Your user sent a message and you ended your turn without sending anything. Reply to them now with commander_send.";
