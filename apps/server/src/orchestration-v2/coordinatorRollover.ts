import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
  ProjectCoordinator,
} from "@sparky/contracts";
import { isSlashCommand } from "@sparky/shared/composerTrigger";

/** The context usage of a provider session the next turn may leave, or null when it must stay. */
export function replaceableSessionUsage(input: {
  readonly projection: Pick<
    OrchestrationV2ThreadProjection,
    "thread" | "providerThreads" | "providerTurns" | "runtimeRequests" | "contextTransfers"
  >;
  readonly message: Pick<
    OrchestrationV2ConversationMessage,
    "text" | "attachments" | "scheduledTaskId" | "creationSource"
  >;
  readonly run: Pick<
    OrchestrationV2Run,
    "restartContinuationOfRunId" | "manualContinuationOfRunId" | "usageLimitContinuationOfRunId"
  >;
}) {
  const { projection, message, run } = input;
  const active = projection.providerThreads.find(
    (candidate) => candidate.id === projection.thread.activeProviderThreadId,
  );
  if (
    active === undefined ||
    // A session gets a second turn first, so a low limit cannot replace it on every message.
    active.firstRunOrdinal === null ||
    active.firstRunOrdinal === active.lastRunOrdinal ||
    active.goal?.status === "active" ||
    // These act on, or belong to, the current session.
    isSlashCommand(message) ||
    message.scheduledTaskId !== undefined ||
    message.creationSource === "provider" ||
    run.restartContinuationOfRunId !== undefined ||
    run.manualContinuationOfRunId !== undefined ||
    run.usageLimitContinuationOfRunId !== undefined ||
    projection.runtimeRequests.some((request) => request.status === "pending") ||
    projection.contextTransfers.some((transfer) => transfer.status === "pending")
  ) {
    return null;
  }
  return (
    projection.providerTurns
      .flatMap((turn) =>
        turn.providerThreadId === active.id && turn.tokenUsage !== undefined
          ? [turn.tokenUsage]
          : [],
      )
      .toSorted((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))[0] ??
    active.contextUsage ??
    null
  );
}

export type ReplaceableSessionUsage = NonNullable<ReturnType<typeof replaceableSessionUsage>>;

/** Whether the coordinator's next turn should leave its provider session for a fresh one. */
export function coordinatorRolloverDue(input: {
  readonly coordinator: ProjectCoordinator;
  readonly usage: ReplaceableSessionUsage;
  readonly nowMs: number;
}): boolean {
  const { coordinator, usage } = input;
  const expiresAt = "promptCacheExpiresAt" in usage ? usage.promptCacheExpiresAt : undefined;
  return (
    (coordinator.rolloverTokens !== null && usage.usedTokens >= coordinator.rolloverTokens) ||
    (coordinator.rolloverOnCacheExpiry &&
      expiresAt !== undefined &&
      Date.parse(expiresAt) <= input.nowMs)
  );
}
