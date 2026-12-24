import { describe, it } from "@effect/vitest";
import { COMMANDER_THREAD_ID } from "@sparky/contracts";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";

describe("Spec: Commander notes", () => {
  it.effect("sends the Commander's notes on its next turn and never to another thread", () => {
    const other = Thread.ref("notes-other");
    return Story.make({ name: "commander-notes" })(
      Story.when(Thread.create(COMMANDER_THREAD_ID), Thread.create(other)),

      Story.when(Thread.send(COMMANDER_THREAD_ID, "Start the parser work")),
      // The rule goes with every turn, even before any note exists.
      Story.call(Provider.startTurn, {
        threadId: COMMANDER_THREAD_ID,
        raw: {
          appContext: [{ key: "sparky_commander_turn", text: /^You are the Commander\./ }],
        },
      }),
      Story.succeed(Provider.startTurn),
      Story.emit(Provider.turnRunning(COMMANDER_THREAD_ID)),
      Story.emit(Provider.turnCompleted(COMMANDER_THREAD_ID)),

      // The Commander keeps a note during its turn; the user reads it in the thread's menu.
      Story.when(
        Thread.commanderNotes(COMMANDER_THREAD_ID, [
          { id: "n1", text: "Ship the parser behind the flag parser.v2." },
        ]),
      ),

      Story.when(Thread.send(COMMANDER_THREAD_ID, "Continue the parser work")),
      Story.call(Provider.startTurn, {
        threadId: COMMANDER_THREAD_ID,
        // The user's words follow the message-id note the server adds to the Commander's prompt.
        text: /Continue the parser work$/,
        raw: {
          appContext: [
            { key: "sparky_commander_turn", text: /^You are the Commander\./ },
            {
              key: "sparky_commander_notes",
              text: /\[n1\] Ship the parser behind the flag parser\.v2\./,
            },
          ],
        },
      }),
      Story.succeed(Provider.startTurn),
      Story.emit(Provider.turnRunning(COMMANDER_THREAD_ID)),
      Story.emit(Provider.turnCompleted(COMMANDER_THREAD_ID)),

      Story.when(Thread.send(other, "Start the other work")),
      Story.call(Provider.startTurn, { threadId: other, raw: { appContext: undefined } }),
      Story.succeed(Provider.startTurn),
      Story.emit(Provider.turnRunning(other)),
      Story.emit(Provider.turnCompleted(other)),
    );
  });
});
