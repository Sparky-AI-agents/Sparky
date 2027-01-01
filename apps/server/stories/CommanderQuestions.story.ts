import { describe, it } from "@effect/vitest";
import { type Commander } from "@sparky/contracts";
import { BUILTIN_COMMANDERS, findCommander } from "@sparky/shared/commanders";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";

function builtin(id: string): Commander {
  const commander = findCommander(BUILTIN_COMMANDERS, id);
  if (commander === undefined) throw new Error(`No built-in Commander "${id}".`);
  return commander;
}

const reminder = {
  key: "sparky_commander_reminder",
  text: /^You are still working as Programmer\./,
  everyTurn: true as const,
};

describe("Spec: Commander questions", () => {
  it.effect(
    "sends open questions to the Commander's next turn and to no other Commander thread",
    () => {
      const lead = Thread.ref("questions-lead");
      const other = Thread.ref("questions-other");
      const programmer = builtin("programmer");
      return Story.make({ name: "commander-questions" })(
        Story.when(
          Thread.create(lead, { commander: programmer }),
          Thread.create(other, { commander: programmer }),
        ),

        Story.when(
          Thread.commanderQuestions(lead, [
            { id: "q1", question: "Keep the old parser for now?", choices: ["Yes", "No"] },
          ]),
        ),
        Story.when(Thread.send(lead, "Start the parser work")),
        Story.call(Provider.startTurn, {
          threadId: lead,
          raw: {
            appContext: [
              {
                key: "sparky_commander_questions",
                text: /\[q1\] Keep the old parser for now\? \(choices: Yes \| No\)/,
              },
              reminder,
            ],
          },
        }),
        Story.succeed(Provider.startTurn),
        Story.emit(Provider.turnRunning(lead)),
        Story.emit(Provider.turnCompleted(lead)),

        Story.when(Thread.send(other, "Start the other work")),
        Story.call(Provider.startTurn, { threadId: other, raw: { appContext: [reminder] } }),
        Story.succeed(Provider.startTurn),
        Story.emit(Provider.turnRunning(other)),
        Story.emit(Provider.turnCompleted(other)),
      );
    },
  );
});
