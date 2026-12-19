import {
  COMMANDER_NAME_MAX_LENGTH,
  COMMANDER_PICTURES,
  CommanderId,
  type Commander,
  type CommanderPicture,
} from "@sparky/contracts";
import { BUILTIN_COMMANDERS, commanderIdFromName } from "@sparky/shared/commanders";
import * as Schema from "effect/Schema";

export type CommanderSetupError = "empty" | "too-long" | "no-letters" | "taken" | "bad-number";

type CommanderSetupLineInput =
  | { readonly kind: "ask"; readonly step: "name" | "picture" }
  | { readonly kind: "answer"; readonly text: string }
  | { readonly kind: "error"; readonly error: CommanderSetupError };

/** `id` is unique within a transcript, which only grows, so it can key the rendered lines. */
export type CommanderSetupLine = CommanderSetupLineInput & { readonly id: number };

const isCommanderId = Schema.is(CommanderId);

function appendLines(
  transcript: ReadonlyArray<CommanderSetupLine>,
  lines: ReadonlyArray<CommanderSetupLineInput>,
): ReadonlyArray<CommanderSetupLine> {
  return [
    ...transcript,
    ...lines.map((line, index) => ({ ...line, id: transcript.length + index })),
  ];
}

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
    };

export interface CommanderSetupResult {
  readonly state: CommanderSetupState;
  /** Set once, on the answer that finishes the setup. The caller saves it. */
  readonly created: Commander | null;
}

export function startCommanderSetup(): CommanderSetupState {
  return { step: "name", transcript: appendLines([], [{ kind: "ask", step: "name" }]) };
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

/** The picture a typed number (1 to 16, in COMMANDER_PICTURES order) picks, or null. */
export function pictureForNumber(text: string): CommanderPicture | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return COMMANDER_PICTURES[Number(trimmed) - 1] ?? null;
}

/** Applies one typed answer (or a clicked picture's number) to the setup. */
export function answerCommanderSetup(
  state: CommanderSetupState,
  text: string,
  takenIds: ReadonlySet<string>,
): CommanderSetupResult {
  const trimmed = text.trim();
  const answer: CommanderSetupLineInput[] =
    trimmed === "" ? [] : [{ kind: "answer", text: trimmed }];

  if (state.step === "name") {
    const error = commanderNameError(trimmed, takenIds);
    if (error !== null) {
      return {
        state: {
          step: "name",
          transcript: appendLines(state.transcript, [...answer, { kind: "error", error }]),
        },
        created: null,
      };
    }
    return {
      state: {
        step: "picture",
        name: trimmed,
        transcript: appendLines(state.transcript, [...answer, { kind: "ask", step: "picture" }]),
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
            { kind: "error", error: "bad-number" },
          ]),
        },
        created: null,
      };
    }
    const template = BUILTIN_COMMANDERS.find((commander) => commander.picture === picture);
    if (template === undefined) return { state, created: null };
    const commander: Commander = {
      id: commanderIdFromName(state.name),
      name: state.name,
      role: template.role,
      picture,
      instructions: template.instructions,
      readOnly: template.readOnly,
    };
    return {
      state: { step: "done", commander, transcript: appendLines(state.transcript, answer) },
      created: commander,
    };
  }

  return { state, created: null };
}
