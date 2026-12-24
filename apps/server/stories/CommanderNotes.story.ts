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

describe("Spec: Commander context", () => {
  it.effect(
    "reminds a Commander on every turn and steer, and sends its notes to no other Commander thread",
    () => {
      const lead = Thread.ref("notes-lead");
      const other = Thread.ref("notes-other");
      const programmer = builtin("programmer");
      return Story.make({ name: "commander-notes" })(
        Story.when(
          Thread.create(lead, { commander: programmer }),
          Thread.create(other, { commander: programmer }),
        ),

        Story.when(Thread.send(lead, "Start the parser work")),
        Story.call(Provider.startTurn, { threadId: lead, raw: { appContext: [reminder] } }),
        Story.succeed(Provider.startTurn),
        Story.emit(Provider.turnRunning(lead)),
        Story.emit(Provider.turnCompleted(lead)),

        // The Commander keeps a note during its turn; the user reads it in the thread's menu.
        Story.when(
          Thread.commanderNotes(lead, [
            { id: "n1", text: "Ship the parser behind the flag parser.v2." },
          ]),
        ),

        Story.when(Thread.send(lead, "Continue the parser work")),
        Story.call(Provider.startTurn, {
          threadId: lead,
          text: "Continue the parser work",
          raw: {
            appContext: [
              {
                key: "sparky_commander_notes",
                text: /\[n1\] Ship the parser behind the flag parser\.v2\./,
              },
              reminder,
            ],
          },
        }),
        Story.succeed(Provider.startTurn),
        Story.emit(Provider.turnRunning(lead)),
        Story.when(Thread.steer(lead, "Check the tests too")),
        Story.call(Provider.steerTurn, {
          threadId: lead,
          raw: { appContext: [{ key: "sparky_commander_notes" }, reminder] },
        }),
        Story.succeed(Provider.steerTurn),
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
