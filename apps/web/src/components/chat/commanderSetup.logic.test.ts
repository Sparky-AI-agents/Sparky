import {
  COMMANDER_INSTRUCTIONS_MAX_LENGTH,
  COMMANDER_NAME_MAX_LENGTH,
  COMMANDER_ROLE_MAX_LENGTH,
} from "@sparky/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  answerCommanderSetup,
  cancelCommanderSetup,
  isCommanderSetupActive,
  pictureForNumber,
  readOnlyAnswer,
  readyCommanderSetup,
  roleFromJob,
  startCommanderSetup,
} from "./commanderSetup.logic";

const NONE = new Set<string>();
const JOB = "Reviews pull requests for bugs and unclear code.";

function afterName(name = "Ada") {
  return answerCommanderSetup(startCommanderSetup(), name, NONE).state;
}

function afterPicture(pictureNumber = "1", name = "Ada") {
  return answerCommanderSetup(afterName(name), pictureNumber, NONE).state;
}

function afterJob(job = JOB, pictureNumber = "1") {
  return answerCommanderSetup(afterPicture(pictureNumber), job, NONE).state;
}

describe("commander setup chat", () => {
  it("opens with the greeting as an assistant line", () => {
    const state = startCommanderSetup();
    expect(state.step).toBe("name");
    expect(state.transcript[0]).toMatchObject({ id: 0, role: "assistant" });
  });

  it("keeps the name step on an empty name and replies without a user line", () => {
    const result = answerCommanderSetup(startCommanderSetup(), "   ", NONE);
    expect(result.state.step).toBe("name");
    expect(result.created).toBeNull();
    expect(result.state.transcript).toHaveLength(2);
  });

  it("rejects a name over the limit, with no id, or taken", () => {
    expect(
      answerCommanderSetup(startCommanderSetup(), "a".repeat(COMMANDER_NAME_MAX_LENGTH + 1), NONE)
        .state.step,
    ).toBe("name");
    expect(answerCommanderSetup(startCommanderSetup(), "!!!", NONE).state.step).toBe("name");
    expect(
      answerCommanderSetup(startCommanderSetup(), "Planner", new Set(["planner"])).state.step,
    ).toBe("name");
  });

  it("asks for a picture after a valid name, with the grid on the prompt", () => {
    const state = afterName("  Ada  ");
    expect(state).toMatchObject({ step: "picture", name: "Ada" });
    expect(state.transcript.at(-1)).toMatchObject({ role: "assistant", kind: "picture-grid" });
  });

  it("re-prompts on a number that is not a picture", () => {
    for (const text of ["0", "17", "abc", "2.5"]) {
      const result = answerCommanderSetup(afterName(), text, NONE);
      expect(result.state.step).toBe("picture");
      expect(result.created).toBeNull();
    }
  });

  it("accepts a number with spaces, a hash or a trailing dot", () => {
    expect(pictureForNumber("# 6")).toBe(pictureForNumber("6"));
    expect(pictureForNumber("6.")).toBe(pictureForNumber("6"));
    expect(pictureForNumber(" 6 ")).toBe(pictureForNumber("6"));
    expect(pictureForNumber("6 apples")).toBeNull();
  });

  it("asks for the job after a picture, with the example on the prompt", () => {
    const state = afterPicture("5");
    expect(state).toMatchObject({ step: "job", name: "Ada", picture: "programmer" });
    expect(state.transcript.at(-1)).toMatchObject({ role: "assistant", kind: "job-prompt" });
  });

  it("takes the role and instructions from the user's job, not from the picture", () => {
    const first = afterJob(JOB, "1");
    const second = afterJob(JOB, "16");
    expect(first.step).toBe("readOnly");
    expect(second.step).toBe("readOnly");
    if (first.step !== "readOnly" || second.step !== "readOnly") return;
    expect(first.role).toBe(second.role);
    expect(first.instructions).toBe(JOB);
    expect(second.instructions).toBe(JOB);
    expect(first.picture).not.toBe(second.picture);
  });

  it("rejects an empty job and a job over the instructions limit", () => {
    const picking = afterPicture();
    const empty = answerCommanderSetup(picking, "   ", NONE);
    expect(empty.state.step).toBe("job");
    expect(empty.state.transcript.at(-1)).toMatchObject({ role: "assistant" });

    const long = answerCommanderSetup(
      picking,
      "x".repeat(COMMANDER_INSTRUCTIONS_MAX_LENGTH + 1),
      NONE,
    );
    expect(long.state.step).toBe("job");
    const atLimit = answerCommanderSetup(
      picking,
      "x".repeat(COMMANDER_INSTRUCTIONS_MAX_LENGTH),
      NONE,
    );
    expect(atLimit.state.step).toBe("readOnly");
  });

  it("derives the role from the first sentence and cuts it at the role limit", () => {
    expect(roleFromJob("Reviews pull requests. Also checks tests.")).toBe("Reviews pull requests.");
    expect(roleFromJob("Plans work\nSecond line here.")).toBe("Plans work");
    const long = roleFromJob("a".repeat(COMMANDER_ROLE_MAX_LENGTH + 50));
    expect(long.length).toBeLessThanOrEqual(COMMANDER_ROLE_MAX_LENGTH);
    expect(long.endsWith("…")).toBe(true);
  });

  it("accepts yes and no in any case with trailing punctuation", () => {
    expect(readOnlyAnswer("yes")).toBe(true);
    expect(readOnlyAnswer("Y.")).toBe(true);
    expect(readOnlyAnswer("NO")).toBe(false);
    expect(readOnlyAnswer("n!")).toBe(false);
    expect(readOnlyAnswer("maybe")).toBeNull();
  });

  it("re-asks on an answer that is not yes or no", () => {
    const result = answerCommanderSetup(afterJob(), "maybe", NONE);
    expect(result.state.step).toBe("readOnly");
    expect(result.created).toBeNull();
  });

  it("creates the Commander from the typed job and yes or no, whatever the picture", () => {
    const result = answerCommanderSetup(afterJob(JOB, "16"), "yes", NONE);
    expect(result.state.step).toBe("done");
    expect(result.created).toEqual({
      id: "ada",
      name: "Ada",
      role: "Reviews pull requests for bugs and unclear code.",
      picture: pictureForNumber("16"),
      instructions: JOB,
      readOnly: true,
    });
    const no = answerCommanderSetup(afterJob(JOB, "16"), "no", NONE);
    expect(no.created?.readOnly).toBe(false);
  });

  it("cancels in the new steps on the word cancel, and on Escape", () => {
    for (const state of [afterPicture(), afterJob()]) {
      const result = answerCommanderSetup(state, " CaNcEl ", NONE);
      expect(result.state.step).toBe("cancelled");
      expect(result.created).toBeNull();
      expect(isCommanderSetupActive(result.state)).toBe(false);
    }
    expect(cancelCommanderSetup(afterJob()).step).toBe("cancelled");
  });

  it("ignores input once the setup is done or cancelled", () => {
    const done = answerCommanderSetup(afterJob(), "yes", NONE).state;
    expect(answerCommanderSetup(done, "2", NONE).state).toBe(done);
    const cancelled = cancelCommanderSetup(afterPicture());
    expect(answerCommanderSetup(cancelled, "Ada", NONE).state).toBe(cancelled);
    expect(cancelCommanderSetup(cancelled)).toBe(cancelled);
  });

  it("adds a ready line after the draft takes the Commander, and only then", () => {
    const done = answerCommanderSetup(afterJob(), "yes", NONE).state;
    const ready = readyCommanderSetup(done);
    expect(ready.step).toBe("done");
    expect(ready.transcript).toHaveLength(done.transcript.length + 1);
    expect(readyCommanderSetup(afterName())).toEqual(afterName());
  });

  it("keeps earlier lines when it restarts", () => {
    const first = cancelCommanderSetup(afterPicture());
    const restarted = startCommanderSetup(first.transcript);
    expect(restarted.step).toBe("name");
    expect(restarted.transcript.length).toBe(first.transcript.length + 1);
    expect(restarted.transcript.map((line) => line.id)).toEqual(
      restarted.transcript.map((_, index) => index),
    );
  });
});
