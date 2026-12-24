import { AgentFeedbackKind, AgentFeedbackTrace } from "@sparky/contracts";
import { resolveSparkyMcpToolId } from "@sparky/shared/sparkyMcpToolPresentation";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

// Code points, as the scrubber caps them, so a valid input stays a valid report after redaction.
const FeedbackText = Schema.String.check(Schema.isMaxCodePoints(300));

/** Turns the outline of a requested report covers at least. */
export const FEEDBACK_TRACE_TURNS = 5;

const reportFields = {
  kind: AgentFeedbackKind,
  subject: Schema.String.annotate({
    description: "Sparky tool name, `sparky` command, or `general`.",
  }),
  expected: FeedbackText,
  actual: FeedbackText,
  workaround: FeedbackText.annotate({ description: "What you did instead, or empty." }),
  // Annotate before the default: an annotation after it never reaches the JSON schema.
  userRequested: Schema.Boolean.annotate({ description: "The user asked for this report." }).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
};

export const FeedbackInput = Schema.Struct({
  ...reportFields,
  turns: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
    .annotate({
      description: "How many recent turns, counting this one, the problem spans.",
    })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))),
});

export const FeedbackTrace = AgentFeedbackTrace;
export type FeedbackTrace = AgentFeedbackTrace;

const storedFields = {
  id: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  source: Schema.Literals(["mcp", "cli"]),
  sent: Schema.Boolean,
};

export const FeedbackReport = Schema.Struct({
  ...reportFields,
  ...storedFields,
  trace: Schema.NullOr(FeedbackTrace),
});

export const automaticFeedbackNote = (sent: boolean) =>
  sent
    ? "Queued metadata for delivery, including kind and subject. The report text (expected, actual, workaround), threadId, id and createdAt stayed local. No conversation was sent."
    : "Saved locally. Nothing was sent.";

/** The local report and delivery status for automatic feedback. */
export const FeedbackSubmitResult = Schema.Struct({
  ...reportFields,
  ...storedFields,
  note: Schema.optionalKey(Schema.String),
  trace: Schema.NullOr(FeedbackTrace.mapFields(Struct.omit(["entries"]))),
});

export const FEEDBACK_AWAITING_APPROVAL_NOTE =
  "The user sees this report in a card and chooses there whether to send it and whether to include the conversation. Nothing is sent until they do, and you will not learn their choice. Do not wait for it or send it another way. Call again only if the user asks to change it; that shows a new card.";

/** What `sparky_feedback` answers for a requested report: shown to the user, not yet sent. */
export const FeedbackAwaitingApproval = Schema.Struct({
  status: Schema.Literal("awaiting_approval"),
  note: Schema.String,
});
export type FeedbackAwaitingApproval = typeof FeedbackAwaitingApproval.Type;

export const FEEDBACK_OFF_MESSAGE =
  "Agent feedback is off. Turn it on in Sparky under Settings > Labs, then try again.";

export class FeedbackOffError extends Schema.TaggedError<FeedbackOffError>()(
  "FeedbackOffError",
  {},
) {
  override get message() {
    return FEEDBACK_OFF_MESSAGE;
  }
}

export type FeedbackSource = "mcp" | "cli";

// Requested reports count when their card is shown, unprompted ones when stored.
export const MAX_REPORTS_PER_TURN = 3;
// Reports from no turn, such as `sparky feedback`, have no turn to count in.
export const MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR = 10;

// One machine sends a problem (a subject and the failed call it follows) once in this long, so a
// day's reports of a problem count machines. Repeats are kept here and not sent.
export const REPEAT_REPORT_WINDOW_HOURS = 24;

export class FeedbackLimitError extends Schema.TaggedError<FeedbackLimitError>()(
  "FeedbackLimitError",
  { scope: Schema.Literals(["turn", "hour", "cards"]) },
) {
  override get message() {
    switch (this.scope) {
      case "turn":
        return `This turn already sent ${MAX_REPORTS_PER_TURN} agent feedback reports; nothing was sent.`;
      case "cards":
        return `This turn already showed the user ${MAX_REPORTS_PER_TURN} agent feedback reports to approve; nothing was shown.`;
      case "hour":
        return `This machine already sent ${MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR} agent feedback reports outside a turn in the last hour; nothing was sent.`;
    }
  }
}

export class FeedbackNotRequestedError extends Schema.TaggedError<FeedbackNotRequestedError>()(
  "FeedbackNotRequestedError",
  { source: Schema.Literals(["mcp", "cli"]) },
) {
  override get message() {
    return this.source === "cli"
      ? "Agent feedback is set to When I ask: ask your agent in a thread to send it, so you can approve what is sent."
      : "Agent feedback is set to When I ask: send a report only when the user asks for one.";
  }
}

export class FeedbackStorageError extends Schema.TaggedError<FeedbackStorageError>()(
  "FeedbackStorageError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Could not save agent feedback.";
  }
}

/** The MCP client label `sparky feedback` signs in with, so its reports count as `cli`. */
export const FEEDBACK_CLI_CLIENT_LABEL = "sparky feedback cli";

/** Listed `sparky` command paths a report may name. */
const SPARKY_CLI_COMMANDS: ReadonlyArray<string> = [
  "sparky",
  "sparky help",
  "sparky serve",
  "sparky app",
  "sparky pair",
  "sparky auth",
  "sparky auth connect-device",
  "sparky auth connect-device approve",
  "sparky auth connect-device list",
  "sparky auth connect-device revoke",
  "sparky auth pairing",
  "sparky auth pairing create",
  "sparky auth pairing list",
  "sparky auth pairing revoke",
  "sparky auth session",
  "sparky auth session issue",
  "sparky auth session list",
  "sparky auth session revoke",
  "sparky environment",
  "sparky environment name",
  "sparky environment link",
  "sparky environment list",
  "sparky environment unlink",
  "sparky mcp",
  "sparky mcp url",
  "sparky browser",
  "sparky browser open",
  "sparky browser setup",
  "sparky project",
  "sparky project add",
  "sparky project remove",
  "sparky project rename",
  "sparky thread",
  "sparky thread list",
  "sparky thread start",
  "sparky thread send",
  "sparky thread show",
  "sparky thread configure",
  "sparky feedback",
  "sparky feedback list",
  "sparky workflow",
  "sparky workflow start",
  "sparky workflow list",
  "sparky workflow show",
  "sparky workflow resume",
  "sparky workflow cancel",
  "sparky workflow signal",
  "sparky workflow withdraw",
  "sparky workflow questions",
  "sparky workflow hooks",
  "sparky workflow store",
  "sparky workflow store list",
  "sparky workflow store set",
  "sparky workflow store delete",
  "sparky up",
  "sparky status",
  "sparky service",
  "sparky service install",
  "sparky service restart",
  "sparky service uninstall",
  "sparky service status",
  "sparky service protect",
  "sparky update",
  "sparky install",
  "sparky uninstall",
  "sparky theme",
  "sparky theme set",
  "sparky theme clear",
  "sparky theme show",
  "sparky trace",
  "sparky trace summary",
  "sparky doctor",
  "sparky policy",
  "sparky policy show",
  "sparky policy check",
  "sparky policy templates",
  "sparky policy settings",
  "sparky triage",
  "sparky connect",
  "sparky connect link",
  "sparky connect login",
  "sparky connect logout",
  "sparky connect publish",
  "sparky connect request",
  "sparky connect request status",
  "sparky connect request cancel",
  "sparky connect status",
  "sparky connect unlink",
];

export type FeedbackInput = typeof FeedbackInput.Type;
export type FeedbackReport = typeof FeedbackReport.Type;

// The shared resolver knows the presented tools; the prefix covers the rest, such as these.
// Codex also registers `sparky-direct` for Sparky it keeps out of Code Mode.
const SPARKY_PREFIX = /^(?:mcp[-_]{1,2})?sparky(?:[-_]?code)?(?:[-_]direct)?(?:_{1,2}|[.:/])/iu;

/** The bare name of a registered Sparky tool however a provider prefixed it, else undefined. */
export const resolveSparkyToolName = (name: string, toolNames: ReadonlyArray<string>) => {
  if (toolNames.includes(name)) return name;
  const tool = resolveSparkyMcpToolId(name) ?? name.replace(SPARKY_PREFIX, "");
  if (toolNames.includes(tool)) return tool;
  // OpenCode 2 prefixes tools with `sparky-<thread>_`, underscores and all: the longest name wins.
  if (!/^sparky-/iu.test(name)) return undefined;
  return toolNames
    .filter((candidate) => name.endsWith(`_${candidate}`))
    .toSorted((a, b) => b.length - a.length)[0];
};

/**
 * The stored subject: a Sparky tool, a `sparky` command, or `general` for anything else. An agent names
 * what it had trouble with, such as a bundled CLI; refusing that loses the report, and storing it
 * would send its free text.
 */
export const resolveFeedbackSubject = (value: string, toolNames: ReadonlyArray<string>) => {
  const subject = value.trim();
  if (SPARKY_CLI_COMMANDS.includes(subject)) return subject;
  return resolveSparkyToolName(subject, toolNames) ?? "general";
};
