import { BUILTIN_COMMANDERS } from "@sparky/shared/commanders";
import { describe, expect, it } from "vite-plus/test";

import {
  answerCommanderSetup,
  cancelCommanderSetup,
  isCommanderSetupActive,
  pictureForNumber,
  readyCommanderSetup,
  startCommanderSetup,
} from "./commanderSetup.logic";

const NONE = new Set<string>();

function picking(name = "Ada") {
  return answerCommanderSetup(startCommanderSetup(), name, NONE).state;
}

describe("commander setup chat", () => {
  it("opens with the greeting as an assistant line", () => {
    const state = startCommanderSetup();
    expect(state.step).toBe("name");
    expect(state.transcript).toHaveLength(1);
    expect(state.transcript[0]).toMatchObject({ id: 0, role: "assistant" });
  });

  it("keeps the name step on an empty name and replies without a user line", () => {
    const result = answerCommanderSetup(startCommanderSetup(), "   ", NONE);
    expect(result.state.step).toBe("name");
    expect(result.created).toBeNull();
    expect(result.state.transcript.at(-1)).toMatchObject({ role: "assistant" });
    expect(result.state.transcript).toHaveLength(2);
  });

  it("rejects a name longer than the Commander name limit", () => {
    const result = answerCommanderSetup(startCommanderSetup(), "a".repeat(61), NONE);
    expect(result.state.step).toBe("name");
    expect(result.state.transcript.at(-2)).toMatchObject({ role: "user" });
    expect(result.state.transcript.at(-1)).toMatchObject({ role: "assistant" });
  });

  it("rejects a name with no letter or digit, since it has no id", () => {
    const result = answerCommanderSetup(startCommanderSetup(), "!!!", NONE);
    expect(result.state.step).toBe("name");
  });

  it("rejects a name whose id collides with an existing Commander", () => {
    const result = answerCommanderSetup(startCommanderSetup(), "Planner", new Set(["planner"]));
    expect(result.state.step).toBe("name");
    expect(result.created).toBeNull();
  });

  it("asks for a picture after a valid name, with the grid on the prompt", () => {
    const result = answerCommanderSetup(startCommanderSetup(), "  Ada  ", NONE);
    expect(result.state).toMatchObject({ step: "picture", name: "Ada" });
    expect(result.state.transcript.at(-1)).toMatchObject({
      role: "assistant",
      kind: "picture-grid",
    });
    expect(result.created).toBeNull();
  });

  it("re-prompts on a number that is not a picture", () => {
    for (const text of ["0", "17", "abc", "2.5"]) {
      const result = answerCommanderSetup(picking(), text, NONE);
      expect(result.state.step).toBe("picture");
      expect(result.state.transcript.at(-1)).toMatchObject({ role: "assistant" });
      expect(result.created).toBeNull();
    }
  });

  it("accepts a number with spaces, a hash or a trailing dot", () => {
    expect(pictureForNumber("# 6")).toBe(pictureForNumber("6"));
    expect(pictureForNumber("6.")).toBe(pictureForNumber("6"));
    expect(pictureForNumber(" 6 ")).toBe(pictureForNumber("6"));
    expect(pictureForNumber("6 apples")).toBeNull();
  });

  it("creates the Commander from the name and the numbered picture", () => {
    const result = answerCommanderSetup(picking("Ada Lovelace"), "5", NONE);
    const programmer = BUILTIN_COMMANDERS.find((commander) => commander.picture === "programmer");

    expect(result.state.step).toBe("done");
    expect(result.created).toEqual({
      id: "ada-lovelace",
      name: "Ada Lovelace",
      role: programmer?.role,
      picture: "programmer",
      instructions: programmer?.instructions,
      readOnly: false,
    });
    expect(result.state.transcript.at(-1)).toMatchObject({
      role: "assistant",
      kind: "done",
      commander: result.created,
    });
  });

  it("cancels at any step on the word cancel, in any case", () => {
    for (const state of [startCommanderSetup(), picking()]) {
      const result = answerCommanderSetup(state, " CaNcEl ", NONE);
      expect(result.state.step).toBe("cancelled");
      expect(result.created).toBeNull();
      expect(isCommanderSetupActive(result.state)).toBe(false);
    }
  });

  it("cancels on Escape without a user line", () => {
    const state = picking();
    const cancelled = cancelCommanderSetup(state);
    expect(cancelled.step).toBe("cancelled");
    expect(cancelled.transcript).toHaveLength(state.transcript.length + 1);
  });

  it("ignores input once the setup is done or cancelled", () => {
    const done = answerCommanderSetup(picking(), "1", NONE).state;
    expect(answerCommanderSetup(done, "2", NONE).state).toBe(done);
    const cancelled = cancelCommanderSetup(picking());
    expect(answerCommanderSetup(cancelled, "Ada", NONE).state).toBe(cancelled);
    expect(cancelCommanderSetup(cancelled)).toBe(cancelled);
  });

  it("keeps earlier lines when it restarts", () => {
    const first = cancelCommanderSetup(picking());
    const restarted = startCommanderSetup(first.transcript);
    expect(restarted.step).toBe("name");
    expect(restarted.transcript.length).toBe(first.transcript.length + 1);
    expect(restarted.transcript.map((line) => line.id)).toEqual(
      restarted.transcript.map((_, index) => index),
    );
  });

  it("adds a ready line after the draft takes the Commander, and only then", () => {
    const done = answerCommanderSetup(picking(), "1", NONE).state;
    const ready = readyCommanderSetup(done);
    expect(ready.step).toBe("done");
    expect(ready.transcript).toHaveLength(done.transcript.length + 1);
    expect(ready.transcript.at(-1)).toMatchObject({ role: "assistant" });
    expect(readyCommanderSetup(picking())).toEqual(picking());
  });
});
