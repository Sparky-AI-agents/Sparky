import {
  COMMANDER_THREAD_ID,
  isProviderNativeSubagentThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadShellSnapshot,
  type OrchestrationV2TurnItem,
  type ThreadId,
} from "@sparky/contracts";
import {
  isCommanderChatItem,
  isCommanderChatMessage,
  isCommanderThread,
} from "@sparky/shared/commanderChat";

/** A run without the fields that quote hidden work. */
export function runForClient(run: OrchestrationV2Run): OrchestrationV2Run {
  if (run.threadId !== COMMANDER_THREAD_ID) return run;
  const {
    output: _output,
    outputSchema: _outputSchema,
    restartCancelledBackgroundWork: _cancelledWork,
    delegatedCompletion: _delegatedCompletion,
    ...shown
  } = run;
  return shown;
}

/** The Commander's projection as a client may hold it. Any other thread's comes back as it is. */
export function threadForClient(
  projection: OrchestrationV2ThreadProjection,
): OrchestrationV2ThreadProjection {
  if (!isCommanderThread(projection.thread)) return projection;
  const clearedAt = projection.thread.commanderChat?.clearedAt;
  return {
    thread: projection.thread,
    runs: projection.runs.map(runForClient),
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    messages: projection.messages.filter((message) => isCommanderChatMessage(message, clearedAt)),
    plans: [],
    turnItems: projection.turnItems.filter((item) => isCommanderChatItem(item, clearedAt)),
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems: projection.visibleTurnItems.filter((row) =>
      isCommanderChatItem(row.item, clearedAt),
    ),
    updatedAt: projection.updatedAt,
  };
}

/**
 * Whether a client may get this event. A clear needs no check here: the user saw what it hides, and
 * clients apply `clearedAt` themselves.
 */
export function isEventForClient(event: OrchestrationV2DomainEvent): boolean {
  if (event.threadId !== COMMANDER_THREAD_ID) return true;
  switch (event.type) {
    case "message.updated":
      return isCommanderChatMessage(event.payload, undefined);
    case "turn-item.updated":
      return isCommanderChatItem(event.payload, undefined);
    case "run.created":
    case "run.updated":
      return true;
    default:
      return event.type.startsWith("thread.");
  }
}

/** Whether a client may read this item, or anything stored in it, on its own. */
export const isItemForClient = (item: OrchestrationV2TurnItem): boolean =>
  item.threadId !== COMMANDER_THREAD_ID || isCommanderChatItem(item, undefined);

/** Whether a client may read what a thread did, beyond its messages: diffs, output, native work. */
export const showsWorkToClient = (threadId: ThreadId): boolean => threadId !== COMMANDER_THREAD_ID;

/**
 * A thread's sidebar row as a client may hold it. The Commander's loses the parts that say what it
 * is doing, and a subagent its provider ran inside it has none: that is its hidden work too.
 */
export function shellForClient(
  shell: OrchestrationV2ThreadShell,
): OrchestrationV2ThreadShell | null {
  if (isCommanderThread(shell)) {
    return {
      ...shell,
      pendingRuntimeRequest: null,
      goal: null,
      pendingBackgroundTasks: [],
      hasActionableProposedPlan: false,
    };
  }
  return shell.lineage.parentThreadId === COMMANDER_THREAD_ID &&
    isProviderNativeSubagentThread(shell)
    ? null
    : shell;
}

const shellListForClient = (shells: ReadonlyArray<OrchestrationV2ThreadShell>) =>
  shells.flatMap((shell) => shellForClient(shell) ?? []);

export const shellsForClient = (
  snapshot: OrchestrationV2ThreadShellSnapshot,
): OrchestrationV2ThreadShellSnapshot => ({
  ...snapshot,
  threads: shellListForClient(snapshot.threads),
  archivedThreads: shellListForClient(snapshot.archivedThreads),
});

/** A page of the Commander's chat, with the bounds of `getTimelinePage`. */
export function chatTimelinePage(
  rows: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  options: {
    readonly afterPosition?: number;
    readonly beforePosition?: number;
    readonly itemId?: string;
    readonly attachmentId?: string;
    readonly limit: number;
  },
) {
  const { afterPosition = -1, beforePosition, itemId, attachmentId, limit } = options;
  const wanted = rows.filter(
    ({ item, sourceItemId }) =>
      (itemId === undefined || sourceItemId === itemId) &&
      (attachmentId === undefined ||
        (item.type === "user_message" &&
          item.attachments.some((attachment) => attachment.id === attachmentId))),
  );
  const before = beforePosition ?? Number.POSITIVE_INFINITY;
  const matching =
    itemId === undefined
      ? wanted.filter(({ position }) => position > afterPosition && position < before)
      : wanted;
  const items =
    beforePosition === undefined
      ? matching.slice(0, limit)
      : matching.slice(Math.max(0, matching.length - limit));
  return {
    items,
    totalItems: rows.length,
    hasMore:
      beforePosition === undefined
        ? matching.length > items.length
        : (wanted.at(-1)?.position ?? -1) >= before,
    hasEarlier:
      (wanted[0]?.position ?? Number.POSITIVE_INFINITY) < (items[0]?.position ?? afterPosition + 1),
  };
}
