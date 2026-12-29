import { isSlashCommand } from "@sparky/shared/composerTrigger";
import { trimMessageText } from "@sparky/shared/model";

export type SendLaterChoiceId = "fifteenMinutes" | "oneHour" | "tonight" | "tomorrowMorning";

interface SendLaterChoice {
  readonly id: SendLaterChoiceId;
  readonly runAt: Date;
}

const MINUTE_MS = 60_000;
const TONIGHT_HOUR = 20;
const TOMORROW_MORNING_HOUR = 9;

/** The quick times offered before the picker. "Tonight" is left out once it has passed. */
export function sendLaterChoices(now: Date): ReadonlyArray<SendLaterChoice> {
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();
  const tonight = new Date(year, month, day, TONIGHT_HOUR);
  const tomorrowMorning = new Date(year, month, day + 1, TOMORROW_MORNING_HOUR);
  return [
    { id: "fifteenMinutes", runAt: new Date(now.getTime() + 15 * MINUTE_MS) },
    { id: "oneHour", runAt: new Date(now.getTime() + 60 * MINUTE_MS) },
    ...(tonight.getTime() > now.getTime() ? [{ id: "tonight" as const, runAt: tonight }] : []),
    { id: "tomorrowMorning", runAt: tomorrowMorning },
  ];
}

/** Why the draft cannot be sent later, or null. Files and context do not travel with a scheduled send yet. */
export function sendLaterBlock(draft: {
  readonly prompt: string;
  readonly hasNonPromptContent: boolean;
}): "empty" | "content" | "command" | null {
  const text = trimMessageText(draft.prompt);
  if (draft.hasNonPromptContent) return "content";
  if (text === "") return "empty";
  if (isSlashCommand({ text, attachments: [] })) return "command";
  return null;
}
