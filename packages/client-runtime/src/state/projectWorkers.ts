import {
  isOrchestrationV2WorkActive,
  type ProjectWorker,
  type ScopedThreadRef,
  type ThreadId,
} from "@sparky/contracts";
import * as DateTime from "effect/DateTime";

import { parseThreadKey, threadKey } from "./entities.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { shellSubagentStatus, type ThreadSubagentOverviewRow } from "./threadSubagents.ts";

interface WorkerSources {
  readonly coordinator: ScopedThreadRef;
  /** Threads the user linked to, or unlinked from, the coordinator. */
  readonly workers: ReadonlyArray<ProjectWorker>;
  /** Threads of every connected environment. */
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}

const refOf = (thread: EnvironmentThreadShell): ScopedThreadRef => ({
  environmentId: thread.environmentId,
  threadId: thread.id,
});

export const workerRowRef = (
  row: ThreadSubagentOverviewRow,
  coordinator: ScopedThreadRef,
): ScopedThreadRef | null =>
  row.remoteChild ??
  row.subagent?.remoteChild ??
  (row.childThreadId === null
    ? null
    : { environmentId: coordinator.environmentId, threadId: row.childThreadId });

function indexWorkers({ coordinator, workers, threads }: WorkerSources) {
  const linked = new Map(
    workers.map((worker) => [
      threadKey({
        environmentId: worker.environmentId ?? coordinator.environmentId,
        threadId: worker.threadId,
      }),
      worker.linked,
    ]),
  );
  const byKey = new Map(threads.map((thread) => [threadKey(refOf(thread)), thread]));
  const parentKeyOf = (key: string, thread: EnvironmentThreadShell): string | null => {
    const explicit = linked.get(key);
    if (explicit !== undefined) return explicit ? threadKey(coordinator) : null;
    const { lineage, delegatedFrom, environmentId } = thread;
    if (lineage.relationshipToParent === "subagent" && lineage.sideChat !== true) {
      return lineage.parentThreadId === null
        ? null
        : threadKey({ environmentId, threadId: lineage.parentThreadId });
    }
    return delegatedFrom == null ? null : threadKey(delegatedFrom);
  };
  const parents = new Map([...byKey].map(([key, thread]) => [key, parentKeyOf(key, thread)]));
  return { linked, byKey, parents };
}

/** Workers whose parent runs in another environment, at any depth below the coordinator. */
export function remoteWorkerRefs(sources: WorkerSources): ReadonlyArray<ScopedThreadRef> {
  const { parents } = indexWorkers(sources);
  const root = threadKey(sources.coordinator);
  const reachesRoot = (start: string) => {
    const seen = new Set<string>();
    let key: string | null | undefined = start;
    while (key != null && key !== root && !seen.has(key)) {
      seen.add(key);
      key = parents.get(key);
    }
    return key === root;
  };
  return [...parents].flatMap(([key, parent]) => {
    const ref = parseThreadKey(key);
    return parent !== null &&
      parseThreadKey(parent).environmentId !== ref.environmentId &&
      ref.environmentId !== sources.coordinator.environmentId &&
      reachesRoot(key)
      ? [ref]
      : [];
  });
}

/** Adds linked threads and remote workers to a coordinator's subagent rows and drops unlinked ones. */
export function withProjectWorkers(
  sources: WorkerSources & { readonly rows: ReadonlyArray<ThreadSubagentOverviewRow> },
): ReadonlyArray<ThreadSubagentOverviewRow> {
  const { coordinator, rows } = sources;
  const { linked, byKey, parents } = indexWorkers(sources);
  const childrenOf = new Map<string, string[]>();
  for (const [key, parent] of parents) {
    if (parent === null) continue;
    const siblings = childrenOf.get(parent);
    if (siblings) siblings.push(key);
    else childrenOf.set(parent, [key]);
  }
  const rowKeyOf = (row: ThreadSubagentOverviewRow) => {
    const ref = workerRowRef(row, coordinator);
    return ref === null ? null : threadKey(ref);
  };
  const placed = new Set<string | null>([threadKey(coordinator), ...rows.map(rowKeyOf)]);
  const isRemote = (key: string) => parseThreadKey(key).environmentId !== coordinator.environmentId;
  const result: ThreadSubagentOverviewRow[] = [];

  const add = (key: string, depth: number, parentThreadId: ThreadId) => {
    if (placed.has(key)) return;
    placed.add(key);
    const ref = parseThreadKey(key);
    const shell = byKey.get(key)?.source ?? null;
    const status = shell === null ? "idle" : shellSubagentStatus(shell);
    const active = isOrchestrationV2WorkActive(status);
    const children = childrenOf.get(key) ?? [];
    const updatedAt = shell?.updatedAt ?? null;
    result.push({
      key: `worker:${key}`,
      depth,
      parentThreadId,
      childThreadId: ref.threadId,
      ...(isRemote(key) ? { remoteChild: { ...ref, label: "" } } : {}),
      subagent: null,
      rawSubagent: null,
      childShell: shell,
      workflowGroup: null,
      stopTarget: null,
      status,
      active,
      subtreeActive: active,
      childCount: children.length,
      startedAt: (active ? shell?.activityRunStartedAt : shell?.latestRunStartedAt) ?? null,
      completedAt: active ? null : (shell?.latestRunCompletedAt ?? null),
      updatedAt,
      sortTimeMs: updatedAt === null ? 0 : DateTime.toEpochMillis(updatedAt),
    });
    for (const child of children) add(child, depth + 1, ref.threadId);
  };

  let dropped = false;
  for (const row of rows) {
    const key = rowKeyOf(row);
    if (row.depth === 0) dropped = key !== null && linked.get(key) === false;
    if (dropped) continue;
    if (key === null) {
      result.push(row);
      continue;
    }
    result.push({ ...row, childShell: row.childShell ?? byKey.get(key)?.source ?? null });
    for (const child of childrenOf.get(key) ?? []) {
      // The overview already decided which local children to show.
      if (isRemote(child)) add(child, row.depth + 1, parseThreadKey(key).threadId);
    }
  }
  for (const child of childrenOf.get(threadKey(coordinator)) ?? []) {
    if (isRemote(child) || linked.get(child) === true) add(child, 0, coordinator.threadId);
  }
  // A linked thread whose environment is offline still needs a row to unlink it from.
  for (const [key, isLinked] of linked) if (isLinked) add(key, 0, coordinator.threadId);
  return result;
}
