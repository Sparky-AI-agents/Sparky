import {
  COMMANDER_THREAD_ID,
  type CommanderApproval,
  type CommanderApprovedAction,
  MessageId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  OrchestratorMcpFailure,
  type ThreadId,
} from "@sparky/contracts";
import { isCommanderChatMessage } from "@sparky/shared/commanderChat";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";

/**
 * Approval for the calls that merge, delete or discard the user's work when the Commander or a
 * thread it drives makes them. A shell can still run `gh pr merge`: only the Commander's
 * instructions cover that. A button approves what its `commander_send` named once pressed, and a
 * typed message approves any call that names its id.
 */

export type ApprovalKind = CommanderApprovedAction["kind"];

export interface ApprovalSpend {
  readonly source: string;
  readonly kind: ApprovalKind;
  readonly target: string;
  /** A typed message approves what the user wrote; a button approves one answer's exact grant. */
  readonly via: "typed" | "button";
}

/** The optional argument a gated tool takes: the user's message that approved the call. */
export const ApprovalMessageIdField = Schema.optional(
  MessageId.annotate({
    description:
      "The id of the user's message in the Commander's chat that approved this, if they typed it.",
  }),
);

const ASK =
  "The user has not approved this. Ask them with a commander_send message whose button approves it, and retry after they press it. Or retry with approvalMessageId set to their typed approval.";
const STALE =
  "The PR has new commits since the user approved it. Ask them again with the new head before merging.";
const WORKER =
  "The Commander started this thread, so it cannot approve this itself. Report back to the Commander, which will ask the user.";
const NOT_TYPED =
  "approvalMessageId is not a message the user typed in the Commander's chat. Ask the user again.";
const REVOKED =
  "The user said no to this, or the question was withdrawn, after that approval. Ask the user again.";
const SPENT = "That approval was already used for this action. Ask the user again.";
const LINEAGE = "The thread's history loops back on itself, so its approval cannot be checked.";

const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });

const storeFailure = (message: string) => (cause: unknown) =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message: `${message}: ${cause instanceof Error ? cause.message : String(cause)}`,
  });

// A queued run is the user's next message, not the turn in progress: it must not end the running turn's gate.
const CURRENT_RUN_STATUSES = new Set(["preparing", "starting", "running", "waiting"]);

const epochMs = (at: DateTime.Utc) => DateTime.toEpochMillis(at);

const isRealUserMessage = (message: OrchestrationV2ConversationMessage): boolean =>
  message.role === "user" && message.createdBy === "user" && message.scheduledTaskId === undefined;

const currentRun = (projection: OrchestrationV2ThreadProjection) =>
  projection.runs.findLast((run) => CURRENT_RUN_STATUSES.has(run.status));

const userStartedCurrentTurn = (projection: OrchestrationV2ThreadProjection): boolean => {
  const run = currentRun(projection);
  return (
    run !== undefined &&
    projection.messages.some((message) => message.runId === run.id && isRealUserMessage(message))
  );
};

interface GrantRow {
  readonly message_id: string;
  readonly button: string;
  readonly head_sha: string | null;
}

const grantsFor = Effect.fn("CommanderApprovals.grantsFor")(function* (
  kind: ApprovalKind,
  target: string,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<GrantRow>`
    SELECT message_id, button, head_sha FROM commander_approval_grant
    WHERE kind = ${kind} AND target = ${target}
  `.pipe(Effect.mapError(storeFailure("Unable to read approvals")));
});

const spentFor = Effect.fn("CommanderApprovals.spentFor")(function* (
  source: string,
  kind: ApprovalKind,
  target: string,
) {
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
  readonly approves: CommanderApproval;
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

/** The thread this one came from: its parent for a subagent, its source for a fork. */
const parentOf = (shell: OrchestrationV2ThreadShell): ThreadId | null => {
  if (shell.lineage.relationshipToParent === "subagent") return shell.lineage.parentThreadId;
  const forkedFrom = shell.forkedFrom;
  return forkedFrom !== null && forkedFrom !== undefined && "threadId" in forkedFrom
    ? forkedFrom.threadId
    : null;
};

type Threads = ThreadManagementService.ThreadManagementService["Service"];

/** Whether the Commander started this thread, directly or through its parents. A loop is refused. */
const isCommanderStarted = Effect.fn("CommanderApprovals.isCommanderStarted")(function* (
  threads: Threads,
  threadId: ThreadId,
) {
  const seen = new Set<ThreadId>();
  let current: ThreadId | null = threadId;
  while (current !== null) {
    if (current === COMMANDER_THREAD_ID) return true;
    if (seen.has(current)) return yield* refuse(LINEAGE);
    seen.add(current);
    const shell: OrchestrationV2ThreadShell | null = yield* threads
      .getThreadShell(current)
      .pipe(Effect.mapError(storeFailure("Unable to read the thread")));
    if (shell === null) return false;
    if (shell.startedByCommander === true) return true;
    current = parentOf(shell);
  }
  return false;
});

/** Whether the turn now running was set going by a Commander-started agent, with no user message in it. */
const turnStartedByCommander = Effect.fn("CommanderApprovals.turnStartedByCommander")(function* (
  threads: Threads,
  projection: OrchestrationV2ThreadProjection,
) {
  const run = currentRun(projection);
  if (run === undefined) return false;
  const inRun = projection.messages.filter((message) => message.runId === run.id);
  if (inRun.some(isRealUserMessage)) return false;
  for (const message of inRun) {
    if (
      message.createdBy === "agent" &&
      message.senderThreadId !== undefined &&
      (yield* isCommanderStarted(threads, message.senderThreadId))
    ) {
      return true;
    }
  }
  return false;
});

const loadProjection = Effect.fn("CommanderApprovals.loadProjection")(function* (
  threads: Threads,
  threadId: ThreadId,
) {
  return yield* threads
    .getThreadProjection(threadId)
    .pipe(Effect.mapError(storeFailure("Unable to read the thread")));
});

/**
 * Whether the calling work is the Commander's to drive: the Commander itself, or a thread the
 * Commander started or an agent it started set running, unless a real user message started the
 * current turn. Such work cannot approve its own merge or delete, and it passes its work on
 * ungated only when the user drove it.
 */
/** `drivenByCommanderFor` with the thread service the caller already holds. */
export const drivenByCommanderWith = Effect.fn("CommanderApprovals.drivenByCommanderWith")(
  function* (threads: Threads, scope: McpInvocationContext.McpInvocationScope) {
    if (scope.client?.senderThread?.threadId === COMMANDER_THREAD_ID) return true;
    if (scope.thread === undefined) return false;
    if (scope.thread.threadId === COMMANDER_THREAD_ID) return true;
    const projection = yield* loadProjection(threads, scope.thread.threadId);
    const driven =
      (yield* isCommanderStarted(threads, scope.thread.threadId)) ||
      (yield* turnStartedByCommander(threads, projection));
    return driven && !userStartedCurrentTurn(projection);
  },
);

export const drivenByCommanderFor = Effect.fn("CommanderApprovals.drivenByCommanderFor")(function* (
  scope: McpInvocationContext.McpInvocationScope,
) {
  return yield* drivenByCommanderWith(
    yield* ThreadManagementService.ThreadManagementService,
    scope,
  );
});

/** `drivenByCommanderFor` for the calling request. */
export const callerDrivenByCommander = Effect.fn("CommanderApprovals.callerDrivenByCommander")(
  function* () {
    return yield* drivenByCommanderFor(yield* McpInvocationContext.McpInvocationContext);
  },
);

/**
 * Whether a later press on another answer, or a withdrawal, on a question for this target came after
 * `sinceMs`. Such a press ends every approval the target had before it.
 */
const revokedSince = (
  projection: OrchestrationV2ThreadProjection,
  questionButtons: ReadonlyMap<string, string>,
  sinceMs: number,
): boolean =>
  projection.messages.some((message) => {
    const answer = message.decisionAnswer;
    if (answer !== undefined) {
      if (epochMs(message.createdAt) <= sinceMs) return false;
      const approving = questionButtons.get(answer.messageId);
      return approving !== undefined && answer.button !== approving;
    }
    // A withdrawal happens when it is recorded, however old the question is.
    return (
      questionButtons.has(message.id) &&
      message.decision?.state.status === "outdated" &&
      message.decision.state.reason === "withdrawn" &&
      epochMs(message.updatedAt) > sinceMs
    );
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
  const threadId = scope.thread?.threadId;
  if (threadId !== COMMANDER_THREAD_ID) {
    // A linked environment's Commander has no thread here, so it cannot approve anything either.
    if (!(yield* callerDrivenByCommander())) return undefined;
    return yield* refuse(WORKER);
  }

  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projection = yield* loadProjection(threads, COMMANDER_THREAD_ID);
  const clearedAt = projection.thread.commanderChat?.clearedAt;
  const grants = yield* grantsFor(input.kind, input.target);
  const questionButtons = new Map(grants.map((grant) => [grant.message_id, grant.button]));

  if (input.approvalMessageId !== undefined) {
    const typed = projection.messages.find((message) => message.id === input.approvalMessageId);
    if (
      typed === undefined ||
      typed.decisionAnswer !== undefined ||
      !isCommanderChatMessage(typed, clearedAt)
    ) {
      return yield* refuse(NOT_TYPED);
    }
    if (revokedSince(projection, questionButtons, epochMs(typed.createdAt))) {
      return yield* refuse(REVOKED);
    }
    if (yield* spentFor(typed.id, input.kind, input.target)) return yield* refuse(SPENT);
    return {
      source: typed.id,
      kind: input.kind,
      target: input.target,
      via: "typed",
    } satisfies ApprovalSpend;
  }

  let stale = false;
  for (const grant of grants) {
    const question = projection.messages.find((message) => message.id === grant.message_id);
    const state = question?.decision?.state;
    if (
      question === undefined ||
      state === undefined ||
      state.status !== "answered" ||
      state.button !== grant.button ||
      !isCommanderChatMessage(question, clearedAt)
    ) {
      continue;
    }
    const press = projection.messages.findLast(
      (message) =>
        message.decisionAnswer?.messageId === grant.message_id &&
        message.decisionAnswer.button === grant.button,
    );
    if (press === undefined || !isCommanderChatMessage(press, clearedAt)) continue;
    if (revokedSince(projection, questionButtons, epochMs(press.createdAt))) continue;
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
      via: "button",
    } satisfies ApprovalSpend;
  }
  return yield* refuse(stale ? STALE : ASK);
});

/**
 * A button approves one merge of one PR at one head. A stacked or auto merge reaches past that, so only a
 * typed approval covers it.
 */
export const refuseWiderThanButton = Effect.fn("CommanderApprovals.refuseWiderThanButton")(
  function* (approval: ApprovalSpend | undefined, wider: boolean) {
    if (approval?.via === "button" && wider) {
      return yield* refuse(
        "A button approval covers one merge of this PR at its head. A stacked or auto merge needs the user to type approval.",
      );
    }
  },
);

/**
 * For work the Commander may not do at all, such as scheduling. Refuses the call when the Commander
 * or a thread it drives makes it; a real user's own turn in a worker is unaffected.
 */
export const refuseWhenCommanderDrives = Effect.fn("CommanderApprovals.refuseWhenDrives")(
  function* (what: string) {
    if (yield* callerDrivenByCommander()) {
      return yield* refuse(`The Commander cannot ${what}. Ask the user to do it.`);
    }
  },
);
