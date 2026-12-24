import { COMMANDER_THREAD_ID, type OrchestrationV2ConversationMessage } from "@sparky/contracts";

/**
 * The Commander reads the id of each message the user typed in its chat, so it can name that message
 * as a typed approval. The server writes the note into the prompt only; the stored text never has it.
 * Any text the Commander reads that already carries the marker is rewritten, so nothing can pass as a
 * note the server wrote. The approval gate checks the id against the chat anyway.
 */
const MARKER = /\[sparky-message-id/giu;
const NEUTRAL = "[sparky\u200B-message-id";

export const neutraliseCommanderMarker = (text: string): string => text.replaceAll(MARKER, NEUTRAL);

export const commanderMessageIdNote = (messageId: string): string =>
  `[sparky-message-id ${messageId}]`;

/** A message the user typed in the Commander's chat, not a press, a schedule, or an agent's text. */
export const isTypedCommanderMessage = (
  message: Pick<
    OrchestrationV2ConversationMessage,
    "threadId" | "role" | "createdBy" | "scheduledTaskId" | "decisionAnswer"
  >,
): boolean =>
  message.threadId === COMMANDER_THREAD_ID &&
  message.role === "user" &&
  message.createdBy === "user" &&
  message.scheduledTaskId === undefined &&
  message.decisionAnswer === undefined;

/**
 * The text a Commander prompt carries for one message: the note with the id for a typed message, and
 * the text with any marker neutralised. Other threads' text is returned unchanged.
 */
export const commanderPromptText = (
  message: Pick<
    OrchestrationV2ConversationMessage,
    "id" | "threadId" | "role" | "createdBy" | "scheduledTaskId" | "decisionAnswer"
  >,
  text: string,
): string => {
  if (message.threadId !== COMMANDER_THREAD_ID) return text;
  const neutral = neutraliseCommanderMarker(text);
  return isTypedCommanderMessage(message)
    ? `${commanderMessageIdNote(message.id)}\n${neutral}`
    : neutral;
};
