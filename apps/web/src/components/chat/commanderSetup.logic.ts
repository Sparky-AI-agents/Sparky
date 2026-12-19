import {
  COMMANDER_NAME_MAX_LENGTH,
  COMMANDER_PICTURES,
  CommanderId,
  type Commander,
  type CommanderPicture,
} from "@sparky/contracts";
import { BUILTIN_COMMANDERS, commanderIdFromName } from "@sparky/shared/commanders";
import { type Msg, msg } from "gt-react";
import * as Schema from "effect/Schema";

export type CommanderSetupError = "empty" | "too-long" | "no-letters" | "taken";

/**
 * One message in the setup chat. A typed answer is raw text; a scripted reply is a message the
 * view translates. `kind` marks the two replies that carry more than text.
 */
export interface CommanderSetupLine {
  /** Unique within a transcript, which only grows, so it can key the rendered lines. */
  readonly id: number;
  readonly role: "assistant" | "user";
  readonly text: string | Msg;
  /** The picture grid rides on its prompt; the done line carries the Commander its buttons act on. */
  readonly kind?: "picture-grid" | "done";
  readonly commander?: Commander;
}

type CommanderSetupLineInput = Omit<CommanderSetupLine, "id">;

export type CommanderSetupState =
  | { readonly step: "name"; readonly transcript: ReadonlyArray<CommanderSetupLine> }
  | {
      readonly step: "picture";
      readonly name: string;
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
  return state !== null && (state.step === "name" || state.step === "picture");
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

  const picture = pictureForNumber(trimmed);
  const template = BUILTIN_COMMANDERS.find((commander) => commander.picture === picture);
  if (picture === null || template === undefined) {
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
  const commander: Commander = {
    id: commanderIdFromName(state.name),
    name: state.name,
    role: template.role,
    picture,
    instructions: template.instructions,
    readOnly: template.readOnly,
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
