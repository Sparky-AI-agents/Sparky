import {
  COMMANDER_THREAD_ID,
  type CommanderDecisionAnswer,
  MessageId,
  type OrchestrationV2ThreadProjection,
  OrchestratorMcpFailure,
  type ThreadId,
} from "@sparky/contracts";
import {
  type CommanderApprovedAction,
  isCommanderChatMessage,
} from "@sparky/shared/commanderChat";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";

/**
 * Approval for the three tools that merge or permanently delete. The server enforces it for calls
 * from the Commander and from threads it started. A shell can still run `gh pr merge`; the rule
 * for that is in the Commander's instructions only.
 *
 * Two kinds of approval count. A button approves what its `commander_send` named, once the user
 * presses it. The user's own typed message approves whatever call names its id.
 */

export type ApprovalKind = CommanderApprovedAction["kind"];

/** The optional argument a gated tool takes: the user's message that approved the call. */
export const ApprovalMessageIdField = Schema.optional(
  MessageId.annotate({
    description: "The id of the user's message in the Commander's chat that approved this, if they typed it.",
  }),
);

export interface ApprovalSpend {
  readonly source: string;
  readonly kind: ApprovalKind;
  readonly target: string;
}

const ASK =
  "The user has not approved this. Ask them with a commander_send message whose button approves it, and retry after they press it. Or retry with approvalMessageId set to their typed approval.";
const STALE =
  "The PR has new commits since the user approved it. Ask them again with the new head before merging.";
const WORKER =
  "The Commander started this thread, so it cannot approve this itself. Report back to the Commander, which will ask the user.";
const NOT_TYPED =
  "approvalMessageId is not a message the user typed in the Commander's chat. Ask the user again.";
const REVOKED =
  "The user said no to this, or the question was withdrawn, after that message. Ask the user again.";
const SPENT = "That approval was already used for this action. Ask the user again.";

const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });

const storeFailure = (message: string) => (cause: unknown) =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: `${message}: ${cause instanceof Error ? cause.message : String(cause)}`,
  });

const CURRENT_RUN_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);

interface GrantRow {
  readonly message_id: string;
  readonly button: string;
  readonly head_sha: string | null;
}

const grantsFor = (kind: ApprovalKind, target: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql<GrantRow>`
      SELECT message_id, button, head_sha FROM commander_approval_grant
      WHERE kind = ${kind} AND target = ${target}
    `.pipe(Effect.mapError(storeFailure("Unable to read approvals")));
  });

const spentFor = (source: string, kind: ApprovalKind, target: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly source: string }>`
      SELECT source FROM commander_approval_spent
      WHERE source = ${source} AND kind = ${kind} AND target = ${target}
    `.pipe(Effect.mapError(storeFailure("Unable to read approvals")));
    return rows.length > 0;
  });

/** Records what a Commander message's approving button covers, once the message is sent. */
export const recordApproval = Effect.fn("CommanderApprovals.record")(function* (input: {
  readonly messageId: MessageId;
  readonly approves: {
    readonly button: string;
    readonly actions: ReadonlyArray<CommanderApprovedAction>;
  };
}) {
  const sql = yield* SqlClient.SqlClient;
  for (const action of input.approves.actions) {
    const headSha = action.kind === "pull_request_merge" ? action.headSha : null;
    yield* sql`
      INSERT INTO commander_approval_grant (message_id, button, kind, target, head_sha)
      VALUES (${input.messageId}, ${input.approves.button}, ${action.kind}, ${action.target}, ${headSha})
      ON CONFLICT (message_id, kind, target) DO NOTHING
    `.pipe(Effect.mapError(storeFailure("Unable to record the approval")));
  }
});

/** Marks an approval used. Called only after its call succeeded, so a failed call keeps it. */
export const spendApproval = Effect.fn("CommanderApprovals.spend")(function* (
  spend: ApprovalSpend | undefined,
) {
  if (spend === undefined) return;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO commander_approval_spent (source, kind, target)
    VALUES (${spend.source}, ${spend.kind}, ${spend.target})
    ON CONFLICT (source, kind, target) DO NOTHING
  `.pipe(Effect.mapError(storeFailure("Unable to record the approval")));
});

const isRealUserTurn = (projection: OrchestrationV2ThreadProjection): boolean => {
  const current = projection.runs.findLast((run) => CURRENT_RUN_STATUSES.has(run.status));
  return (
    current !== undefined &&
    projection.messages.some(
      (message) =>
        message.runId === current.id &&
        message.role === "user" &&
        message.createdBy === "user" &&
        message.scheduledTaskId === undefined,
    )
  );
};

/** A thread the Commander started, or a subagent under one. */
const isCommanderControlled = (
  threads: ThreadManagementService.ThreadManagementService["Service"],
  threadId: ThreadId,
  depth = 0,
): Effect.Effect<boolean, OrchestratorMcpFailure> =>
  Effect.gen(function* () {
    if (threadId === COMMANDER_THREAD_ID) return true;
    if (depth > 5) return false;
    const shell = yield* threads
      .getThreadShell(threadId)
      .pipe(Effect.mapError(storeFailure("Unable to read the thread")));
    if (shell === null) return false;
    if (shell.startedByCommander === true) return true;
    const parent = shell.lineage.parentThreadId;
    return shell.lineage.relationshipToParent === "subagent" && parent !== null
      ? yield* isCommanderControlled(threads, parent, depth + 1)
      : false;
  });

/**
 * Decides whether a gated call may go ahead. Undefined means it may, with nothing to spend: an
 * ordinary thread, a call from outside Sparky, or a worker answering a real user's turn. Otherwise
 * it returns the approval to spend after the call succeeds, or refuses with what to do next.
 */
export const requireApproval = Effect.fn("CommanderApprovals.require")(function* (input: {
  readonly kind: ApprovalKind;
  readonly target: string;
  readonly approvalMessageId?: MessageId | undefined;
  readonly expectedHeadSha?: string | undefined;
}) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.thread === undefined) return undefined;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const threadId = scope.thread.threadId;
  if (!(yield* isCommanderControlled(threads, threadId))) return undefined;

  if (threadId !== COMMANDER_THREAD_ID) {
    const projection = yield* threads
      .getThreadProjection(threadId)
      .pipe(Effect.mapError(storeFailure("Unable to read the thread")));
    return isRealUserTurn(projection) ? undefined : yield* refuse(WORKER);
  }

  const projection = yield* threads
    .getThreadProjection(COMMANDER_THREAD_ID)
    .pipe(Effect.mapError(storeFailure("Unable to read the Commander's chat")));
  const clearedAt = projection.thread.commanderChat?.clearedAt;
  const grants = yield* grantsFor(input.kind, input.target);

  if (input.approvalMessageId !== undefined) {
    const typed = projection.messages.find((message) => message.id === input.approvalMessageId);
    if (
      typed === undefined ||
      typed.decisionAnswer !== undefined ||
      !isCommanderChatMessage(typed, clearedAt) ||
      typed.role !== "user"
    ) {
      return yield* refuse(NOT_TYPED);
    }
    // A later "no" on this target, or a withdrawn question for it, ends the typed approval.
    const questionIds = new Map(grants.map((grant) => [grant.message_id, grant.button]));
    const revoked = projection.messages.some((message) => {
      if (DateTime.toEpochMillis(message.createdAt) <= DateTime.toEpochMillis(typed.createdAt)) {
        return false;
      }
      const answer: CommanderDecisionAnswer | undefined = message.decisionAnswer;
      if (answer !== undefined) {
        const approving = questionIds.get(answer.messageId);
        return approving !== undefined && answer.button !== approving;
      }
      return (
        questionIds.has(message.id) &&
        message.decision?.state.status === "outdated" &&
        message.decision.state.reason === "withdrawn" &&
        DateTime.toEpochMillis(message.updatedAt) > DateTime.toEpochMillis(typed.createdAt)
      );
    });
    if (revoked) return yield* refuse(REVOKED);
    if (yield* spentFor(typed.id, input.kind, input.target)) return yield* refuse(SPENT);
    return { source: typed.id, kind: input.kind, target: input.target } satisfies ApprovalSpend;
  }

  let stale = false;
  for (const grant of grants) {
    const question = projection.messages.find((message) => message.id === grant.message_id);
    const state = question?.decision?.state;
    if (state === undefined || state.status !== "answered" || state.button !== grant.button) {
      continue;
    }
    if (
      input.kind === "pull_request_merge" &&
      grant.head_sha !== null &&
      input.expectedHeadSha !== grant.head_sha
    ) {
      stale = true;
      continue;
    }
    if (yield* spentFor(grant.message_id, input.kind, input.target)) continue;
    return {
      source: grant.message_id,
      kind: input.kind,
      target: input.target,
    } satisfies ApprovalSpend;
  }
  return yield* refuse(stale ? STALE : ASK);
});
