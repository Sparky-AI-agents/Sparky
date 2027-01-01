import type { CommanderQuestion } from "@sparky/contracts";

/** Questions sent with each turn. Small, so they never crowd out the notes or the user's message. */
const QUESTIONS_CONTEXT_MAX_LENGTH = 800;

const QUESTIONS_CONTEXT_HEADER =
  "Questions you left for the user that are still open, each with its id in brackets. Do not ask them again. The user answers them on the job board; close one with sparky_commander_questions once it no longer needs an answer.";

/**
 * The open questions a Commander reads each turn, within a small character budget. Undefined when
 * there are none to send.
 */
export function commanderQuestionsContext(
  questions: ReadonlyArray<CommanderQuestion>,
): string | undefined {
  let budget = QUESTIONS_CONTEXT_MAX_LENGTH - QUESTIONS_CONTEXT_HEADER.length - 1;
  const lines: Array<string> = [];
  for (const question of questions) {
    const choices =
      question.choices.length === 0 ? "" : ` (choices: ${question.choices.join(" | ")})`;
    const line = `- [${question.id}] ${question.question.replaceAll(/\s+/g, " ")}${choices}`;
    if (line.length + 1 > budget) break;
    budget -= line.length + 1;
    lines.push(line);
  }
  return lines.length === 0 ? undefined : [QUESTIONS_CONTEXT_HEADER, ...lines].join("\n");
}
