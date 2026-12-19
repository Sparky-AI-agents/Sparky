import {
  COMMANDER_INSTRUCTIONS_MAX_LENGTH,
  COMMANDER_NAME_MAX_LENGTH,
  COMMANDER_PICTURES,
  COMMANDER_ROLE_MAX_LENGTH,
  CommanderId,
  type Commander,
  type CommanderPicture,
} from "@sparky/contracts";
import { commanderIdFromName } from "@sparky/shared/commanders";
import { type Msg, msg } from "gt-react";
import * as Schema from "effect/Schema";

export type CommanderSetupError = "empty" | "too-long" | "no-letters" | "taken";

/**
 * One message in the setup chat. A typed answer is raw text; a scripted reply is a message the
 * view translates. `kind` marks the replies that carry more than text.
 */
export interface CommanderSetupLine {
  /** Unique within a transcript, which only grows, so it can key the rendered lines. */
  readonly id: number;
  readonly role: "assistant" | "user";
  readonly text: string | Msg;
  /**
   * The picture grid rides on its prompt; the job prompt shows an example; the done line
   * carries the Commander its buttons act on.
   */
  readonly kind?: "picture-grid" | "job-prompt" | "done";
  readonly commander?: Commander;
}

type CommanderSetupLineInput = Omit<CommanderSetupLine, "id">;

/** A picture is only a look. The job and the read-only answer are the user's own. */
export type CommanderSetupState =
  | { readonly step: "name"; readonly transcript: ReadonlyArray<CommanderSetupLine> }
  | {
      readonly step: "picture";
      readonly name: string;
      readonly transcript: ReadonlyArray<CommanderSetupLine>;
    }
  | {
      readonly step: "job";
      readonly name: string;
      readonly picture: CommanderPicture;
      readonly transcript: ReadonlyArray<CommanderSetupLine>;
    }
  | {
      readonly step: "readOnly";
      readonly name: string;
      readonly picture: CommanderPicture;
      readonly role: string;
      readonly instructions: string;
      readonly transcript: ReadonlyArray<CommanderSetupLine>;
    }
  | {
      readonly step: "done";
      readonly commander: Commander;
      readonly transcript: ReadonlyArray<CommanderSetupLine>;
    }
  | { readonly step: "cancelled"; readonly transcript: ReadonlyArray<CommanderSetupLine> };

export interface CommanderSetupResult {
  readonly state: CommanderSetupState;
  /** Set once, on the answer that finishes the setup. The caller saves it. */
  readonly created: Commander | null;
}

const isCommanderId = Schema.is(CommanderId);
const CANCEL_WORD = /^cancel$/i;
const PICTURE_NUMBER = /^#?\s*(\d+)\.?$/;
const YES_OR_NO = /^(yes|y|no|n)[.!?]*$/i;

function appendLines(
  transcript: ReadonlyArray<CommanderSetupLine>,
  lines: ReadonlyArray<CommanderSetupLineInput>,
): ReadonlyArray<CommanderSetupLine> {
  return [
    ...transcript,
    ...lines.map((line, index) => ({ ...line, id: transcript.length + index })),
  ];
}

/** Waiting for a typed answer. Only an active setup takes input. */
export function isCommanderSetupActive(state: CommanderSetupState | null): boolean {
  return (
    state !== null &&
    (state.step === "name" ||
      state.step === "picture" ||
      state.step === "job" ||
      state.step === "readOnly")
  );
}

/** Opens the setup with its greeting, after any earlier lines of the same conversation. */
export function startCommanderSetup(
  transcript: ReadonlyArray<CommanderSetupLine> = [],
): CommanderSetupState {
  return {
    step: "name",
    transcript: appendLines(transcript, [
      {
        role: "assistant",
        text: msg`Hi, I'm your Commander guide. Let's set one up. What should we call your Commander?`,
      },
    ]),
  };
}

/** Ends an active setup with a reply. Anything else is returned unchanged. */
export function cancelCommanderSetup(state: CommanderSetupState): CommanderSetupState {
  if (!isCommanderSetupActive(state)) return state;
  return {
    step: "cancelled",
    transcript: appendLines(state.transcript, [{ role: "assistant", text: msg`Okay, cancelled.` }]),
  };
}

/** After a draft takes the Commander, a line that tells the user what to do next. */
export function readyCommanderSetup(state: CommanderSetupState): CommanderSetupState {
  if (state.step !== "done") return state;
  return {
    ...state,
    transcript: appendLines(state.transcript, [
      {
        role: "assistant",
        text: msg`Ready. Type your first message below to start a thread as ${{ name: state.commander.name }}.`,
      },
    ]),
  };
}

/** The first problem with a typed name, or null when it can become a Commander. */
export function commanderNameError(
  name: string,
  takenIds: ReadonlySet<string>,
): CommanderSetupError | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return "empty";
  if (trimmed.length > COMMANDER_NAME_MAX_LENGTH) return "too-long";
  const id = commanderIdFromName(trimmed);
  if (!isCommanderId(id)) return "no-letters";
  if (takenIds.has(id)) return "taken";
  return null;
}

/** The picture a typed number picks (1 to 16, in COMMANDER_PICTURES order), or null. Accepts "6", "# 6" and "6.". */
export function pictureForNumber(text: string): CommanderPicture | null {
  const match = PICTURE_NUMBER.exec(text.trim());
  if (match === null) return null;
  return COMMANDER_PICTURES[Number(match[1]) - 1] ?? null;
}

/**
 * The role is the job's first sentence, cut to the role limit with an ellipsis. It comes from
 * the user's own text only, never from a built-in Commander.
 */
export function roleFromJob(job: string): string {
  const firstLine = (job.split(/\r?\n/)[0] ?? "").trim();
  const sentence = /^.*?[.!?](?=\s|$)/.exec(firstLine)?.[0] ?? firstLine;
  if (sentence.length <= COMMANDER_ROLE_MAX_LENGTH) return sentence;
  return `${sentence.slice(0, COMMANDER_ROLE_MAX_LENGTH - 1).trimEnd()}…`;
}

/** true or false for a yes or no answer, or null for anything else. */
export function readOnlyAnswer(text: string): boolean | null {
  const match = YES_OR_NO.exec(text.trim());
  if (match === null) return null;
  return match[1]?.toLowerCase().startsWith("y") ?? null;
}

function nameErrorReply(error: CommanderSetupError): string | Msg {
  switch (error) {
    case "empty":
      return msg`Please type a name first.`;
    case "too-long":
      return msg`Keep the name to ${{ max: COMMANDER_NAME_MAX_LENGTH }} characters or fewer.`;
    case "no-letters":
      return msg`Use a name with at least one letter or digit.`;
    case "taken":
      return msg`A Commander with this name already exists. Pick another name.`;
  }
}

/** Applies one typed answer, or a clicked picture's number, to the setup. */
export function answerCommanderSetup(
  state: CommanderSetupState,
  text: string,
  takenIds: ReadonlySet<string>,
): CommanderSetupResult {
  if (state.step === "done" || state.step === "cancelled") return { state, created: null };

  const trimmed = text.trim();
  if (CANCEL_WORD.test(trimmed)) {
    return {
      state: cancelCommanderSetup({
        ...state,
        transcript: appendLines(state.transcript, [{ role: "user", text: trimmed }]),
      }),
      created: null,
    };
  }
  const answer: CommanderSetupLineInput[] = trimmed === "" ? [] : [{ role: "user", text: trimmed }];

  if (state.step === "name") {
    const error = commanderNameError(trimmed, takenIds);
    if (error !== null) {
      return {
        state: {
          step: "name",
          transcript: appendLines(state.transcript, [
            ...answer,
            { role: "assistant", text: nameErrorReply(error) },
          ]),
        },
        created: null,
      };
    }
    return {
      state: {
        step: "picture",
        name: trimmed,
        transcript: appendLines(state.transcript, [
          ...answer,
          {
            role: "assistant",
            kind: "picture-grid",
            text: msg`Nice, ${{ name: trimmed }}. Now pick a picture: type its number.`,
          },
        ]),
      },
      created: null,
    };
  }

  if (state.step === "picture") {
    const picture = pictureForNumber(trimmed);
    if (picture === null) {
      return {
        state: {
          ...state,
          transcript: appendLines(state.transcript, [
            ...answer,
            {
              role: "assistant",
              text: msg`Type a number from 1 to ${{ max: COMMANDER_PICTURES.length }}.`,
            },
          ]),
        },
        created: null,
      };
    }
    return {
      state: {
        step: "job",
        name: state.name,
        picture,
        transcript: appendLines(state.transcript, [
          ...answer,
          {
            role: "assistant",
            kind: "job-prompt",
            text: msg`What should ${{ name: state.name }} do? Describe its job in a sentence or two.`,
          },
        ]),
      },
      created: null,
    };
  }

  if (state.step === "job") {
    if (trimmed === "") {
      return {
        state: {
          ...state,
          transcript: appendLines(state.transcript, [
            { role: "assistant", text: msg`Please describe the job first.` },
          ]),
        },
        created: null,
      };
    }
    if (trimmed.length > COMMANDER_INSTRUCTIONS_MAX_LENGTH) {
      return {
        state: {
          ...state,
          transcript: appendLines(state.transcript, [
            ...answer,
            {
              role: "assistant",
              text: msg`Keep it to ${{ max: COMMANDER_INSTRUCTIONS_MAX_LENGTH }} characters or fewer.`,
            },
          ]),
        },
        created: null,
      };
    }
    return {
      state: {
        step: "readOnly",
        name: state.name,
        picture: state.picture,
        role: roleFromJob(trimmed),
        instructions: trimmed,
        transcript: appendLines(state.transcript, [
          ...answer,
          {
            role: "assistant",
            text: msg`Should ${{ name: state.name }} only plan and delegate, without editing files or running commands? Type yes or no.`,
          },
        ]),
      },
      created: null,
    };
  }

  // readOnly
  const readOnly = readOnlyAnswer(trimmed);
  if (readOnly === null) {
    return {
      state: {
        ...state,
        transcript: appendLines(state.transcript, [
          ...answer,
          { role: "assistant", text: msg`Please answer yes or no.` },
        ]),
      },
      created: null,
    };
  }
  const commander: Commander = {
    id: commanderIdFromName(state.name),
    name: state.name,
    role: state.role,
    picture: state.picture,
    instructions: state.instructions,
    readOnly,
  };
  return {
    state: {
      step: "done",
      commander,
      transcript: appendLines(state.transcript, [
        ...answer,
        {
          role: "assistant",
          kind: "done",
          commander,
          text: msg`Done! ${{ name: commander.name }} is ready.`,
        },
      ]),
    },
    created: commander,
  };
}
