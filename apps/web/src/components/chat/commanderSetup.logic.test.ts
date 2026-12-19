import { BUILTIN_COMMANDERS } from "@sparky/shared/commanders";
import { describe, expect, it } from "vite-plus/test";

import { answerCommanderSetup, startCommanderSetup } from "./commanderSetup.logic";

const NONE = new Set<string>();

describe("commander setup", () => {
  it("keeps the name step when the name is empty", () => {
    const result = answerCommanderSetup(startCommanderSetup(), "   ", NONE);
    expect(result.state.step).toBe("name");
    expect(result.created).toBeNull();
    expect(result.state.transcript.at(-1)).toMatchObject({ kind: "error", error: "empty" });
  });

  it("rejects a name longer than the Commander name limit", () => {
    const result = answerCommanderSetup(startCommanderSetup(), "a".repeat(61), NONE);
    expect(result.state.step).toBe("name");
    expect(result.state.transcript.at(-1)).toMatchObject({ kind: "error", error: "too-long" });
  });

  it("rejects a name with no letter or digit, since it has no id", () => {
    const result = answerCommanderSetup(startCommanderSetup(), "!!!", NONE);
    expect(result.state.step).toBe("name");
    expect(result.state.transcript.at(-1)).toMatchObject({ kind: "error", error: "no-letters" });
  });

  it("rejects a name whose id collides with an existing Commander", () => {
    const result = answerCommanderSetup(startCommanderSetup(), "Planner", new Set(["planner"]));
    expect(result.state.step).toBe("name");
    expect(result.state.transcript.at(-1)).toMatchObject({ kind: "error", error: "taken" });
  });

  it("moves to the picture step with a valid name", () => {
    const result = answerCommanderSetup(startCommanderSetup(), "  Ada  ", NONE);
    expect(result.state).toMatchObject({ step: "picture", name: "Ada" });
    expect(result.created).toBeNull();
  });

  it("re-prompts on a number that is not a picture", () => {
    const picking = answerCommanderSetup(startCommanderSetup(), "Ada", NONE).state;
    for (const text of ["0", "17", "abc", "2.5"]) {
      const result = answerCommanderSetup(picking, text, NONE);
      expect(result.state.step).toBe("picture");
      expect(result.state.transcript.at(-1)).toMatchObject({ kind: "error", error: "bad-number" });
      expect(result.created).toBeNull();
    }
  });

  it("creates the Commander from the name and the numbered picture", () => {
    const picking = answerCommanderSetup(startCommanderSetup(), "Ada Lovelace", NONE).state;
    const result = answerCommanderSetup(picking, "5", NONE);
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
  });

  it("ignores input once the setup is done", () => {
    const picking = answerCommanderSetup(startCommanderSetup(), "Ada", NONE).state;
    const done = answerCommanderSetup(picking, "1", NONE).state;
    const result = answerCommanderSetup(done, "2", NONE);
    expect(result.state).toBe(done);
    expect(result.created).toBeNull();
  });
});
