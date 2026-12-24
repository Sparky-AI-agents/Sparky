import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  EnvironmentId,
  ForwardCompatibleOptional,
  IsoDateTime,
  MessageId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ChatAttachmentId } from "./chatAttachment.ts";

/**
 * The Commander's thread, one in every environment. The id is its identity: the server creates it
 * once, and refuses to archive, delete, fork or move it. Its name is the thread's title and its
 * model the thread's `modelSelection`.
 */
export const COMMANDER_THREAD_ID = ThreadId.make("commander");

/** The shipped pictures. A picture never changes what a thread can do. */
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

export const CommanderAvatar = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("builtin"), picture: CommanderPicture }),
  /** An image from the environment's attachment store. */
  Schema.Struct({ kind: Schema.Literal("upload"), attachmentId: ChatAttachmentId }),
]);
export type CommanderAvatar = typeof CommanderAvatar.Type;

/** What only the Commander's thread stores. */
export const CommanderChat = Schema.Struct({
  /** Absent, or a picture this build does not ship: the default one. */
  avatar: ForwardCompatibleOptional(CommanderAvatar),
  /** Everything up to here was cleared: no client gets it, and the next turn starts fresh. */
  clearedAt: Schema.optionalKey(IsoDateTime),
});
export type CommanderChat = typeof CommanderChat.Type;

const COMMANDER_BUTTONS_MAX_COUNT = 4;
const COMMANDER_BUTTON_LABEL_MAX_LENGTH = 40;

const CommanderButtonLabel = TrimmedNonEmptyString.check(
  Schema.isMaxLength(COMMANDER_BUTTON_LABEL_MAX_LENGTH),
);

/** Labels, in order. A press names its label, so no two may match. */
export const CommanderButtons = Schema.Array(CommanderButtonLabel).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(COMMANDER_BUTTONS_MAX_COUNT),
  Schema.makeFilter(
    (labels) => new Set(labels).size === labels.length || "Button labels must differ.",
  ),
);

/** A question the Commander sent with buttons. Only an `open` one can be pressed, and it never reopens. */
/**
 * One thing a button approves. The server gates the matching tool on it, and a merge also names the
 * head the user saw, so a push after the question no longer counts.
 */
export const CommanderApprovedAction = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("pull_request_merge"),
    target: TrimmedNonEmptyString.annotate({ description: "The PR URL." }),
    headSha: TrimmedNonEmptyString.annotate({ description: "The PR head the user is shown." }),
  }),
  Schema.Struct({
    kind: Schema.Literal("project_delete"),
    target: TrimmedNonEmptyString.annotate({ description: "The project id." }),
  }),
  Schema.Struct({
    kind: Schema.Literal("schedule_delete"),
    target: TrimmedNonEmptyString.annotate({ description: "The scheduled task id." }),
  }),
  Schema.Struct({
    kind: Schema.Literal("thread_merge_back"),
    target: TrimmedNonEmptyString.annotate({ description: "The thread the code merges into." }),
  }),
  Schema.Struct({
    kind: Schema.Literal("queue_cancel"),
    target: TrimmedNonEmptyString.annotate({
      description: "The thread id and queued run id, as threadId/runId.",
    }),
  }),
  Schema.Struct({
    kind: Schema.Literal("store_delete"),
    target: TrimmedNonEmptyString.annotate({ description: "The workflow store key." }),
  }),
]);
export type CommanderApprovedAction = typeof CommanderApprovedAction.Type;

/** The button that approves the actions, and what it covers. Other buttons approve nothing. */
export const CommanderApproval = Schema.Struct({
  button: TrimmedNonEmptyString,
  actions: Schema.Array(CommanderApprovedAction).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(10),
  ),
});
export type CommanderApproval = typeof CommanderApproval.Type;

export const CommanderDecision = Schema.Struct({
  buttons: CommanderButtons,
  /** Shown to the user: which actions the approving button covers. */
  approves: Schema.optional(CommanderApproval),
  state: Schema.Union([
    Schema.Struct({ status: Schema.Literal("open") }),
    Schema.Struct({ status: Schema.Literal("answered"), button: CommanderButtonLabel }),
    Schema.Struct({
      status: Schema.Literal("outdated"),
      /** `replied`: the user typed an answer. `withdrawn`: the Commander no longer needs one. */
      reason: Schema.Literals(["replied", "withdrawn"]),
    }),
  ]),
});
export type CommanderDecision = typeof CommanderDecision.Type;

/** The button a user's message pressed. The message's text is the label. */
export const CommanderDecisionAnswer = Schema.Struct({
  messageId: MessageId,
  button: CommanderButtonLabel,
});
export type CommanderDecisionAnswer = typeof CommanderDecisionAnswer.Type;

/**
 * The environment whose Commander is the user's, stored on every environment they use. One that
 * names another environment stands down: its Commander never wakes by itself.
 */
export const CommanderHome = Schema.Struct({
  environmentId: EnvironmentId,
  /** Names the environment to a client that is not connected to it. */
  label: TrimmedNonEmptyString,
  chosenAt: IsoDateTime,
});
export type CommanderHome = typeof CommanderHome.Type;

// Everything below but the notes is the old personas. docs/internals/18_commander.md lists what
// deletes it.

const COMMANDER_ID_MAX_LENGTH = 64;
export const COMMANDER_NAME_MAX_LENGTH = 60;
export const COMMANDER_ROLE_MAX_LENGTH = 160;
/** Codex truncates a context entry over 4,000 bytes. At 3 bytes a character, name, role and instructions at their caps still fit one with the persona wrapper. */
export const COMMANDER_INSTRUCTIONS_MAX_LENGTH = 1_000;
const COMMANDER_NOTE_MAX_LENGTH = 200;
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
