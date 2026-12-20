import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/** The shipped pictures. A Commander picks one; there are no uploads. */
export const COMMANDER_PICTURES = [
  "commander",
  "planner",
  "architect",
  "ui-designer",
  "programmer",
  "debugger",
  "code-reviewer",
  "qa-tester",
  "security-engineer",
  "database-engineer",
  "devops-engineer",
  "mobile-developer",
  "data-analyst",
  "technical-writer",
  "support-agent",
  "researcher",
] as const;

export const CommanderPicture = Schema.Literals(COMMANDER_PICTURES);
export type CommanderPicture = typeof CommanderPicture.Type;

const COMMANDER_ID_MAX_LENGTH = 64;
export const COMMANDER_NAME_MAX_LENGTH = 60;
export const COMMANDER_ROLE_MAX_LENGTH = 160;
/** Codex truncates a context entry over 4,000 bytes. At 3 bytes a character, name, role and instructions at their caps still fit one with the persona wrapper. */
export const COMMANDER_INSTRUCTIONS_MAX_LENGTH = 1_000;
export const COMMANDER_NOTE_MAX_LENGTH = 200;
export const COMMANDER_NOTES_MAX_COUNT = 20;
/** Notes sent with each turn. Codex truncates a context entry over 4,000 bytes, and 1,000 characters is at most 3,000 bytes. */
export const COMMANDER_NOTES_CONTEXT_MAX_LENGTH = 1_000;

/** A slug: lowercase letters, digits and `-`. It is what `delegate_task` and launches name. */
export const CommanderId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(COMMANDER_ID_MAX_LENGTH),
  Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/),
);
export type CommanderId = typeof CommanderId.Type;

/**
 * A named persona with a picture. A thread stores a whole copy when it is
 * created, so editing or deleting a Commander never changes a thread that
 * already wears it.
 */
export const Commander = Schema.Struct({
  id: CommanderId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(COMMANDER_NAME_MAX_LENGTH)),
  /** One line saying what this Commander does; shown next to its name. */
  role: TrimmedNonEmptyString.check(Schema.isMaxLength(COMMANDER_ROLE_MAX_LENGTH)),
  picture: CommanderPicture,
  /** Persona text the model reads at the start of every turn. */
  instructions: TrimmedNonEmptyString.check(Schema.isMaxLength(COMMANDER_INSTRUCTIONS_MAX_LENGTH)),
  /** A read-only Commander plans and delegates; its own edit and shell tools are denied where the provider can. */
  readOnly: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
});
export type Commander = typeof Commander.Type;

/** A fact a Commander keeps for its own thread. The user can read and delete it. */
export const CommanderNote = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(COMMANDER_NOTE_MAX_LENGTH)),
});
export type CommanderNote = typeof CommanderNote.Type;

export const CommanderNotes = Schema.Array(CommanderNote).check(
  Schema.isMaxLength(COMMANDER_NOTES_MAX_COUNT),
);
