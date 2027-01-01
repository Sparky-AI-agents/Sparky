import { scopeThreadRef } from "@sparky/client-runtime/environment";
import type { EnvironmentThreadShell } from "@sparky/client-runtime/state/models";
import type {
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  ScopedThreadRef,
  ThreadId,
} from "@sparky/contracts";

export const COMPARE_MIN_THREADS = 2;
export const COMPARE_MAX_THREADS = 4;

interface CompareSearch {
  readonly threads: ReadonlyArray<{ readonly environmentId: string; readonly threadId: string }>;
}

/** Keeps only well-formed, distinct threads, and at most the compare limit. */
export function compareSearchFromUrl(raw: Record<string, unknown>): CompareSearch {
  const threads: Array<CompareSearch["threads"][number]> = [];
  for (const entry of Array.isArray(raw.threads) ? raw.threads : []) {
    if (threads.length === COMPARE_MAX_THREADS) break;
    const { environmentId, threadId } = (entry ?? {}) as Record<string, unknown>;
    if (typeof environmentId !== "string" || typeof threadId !== "string") continue;
    if (environmentId === "" || threadId === "") continue;
    const duplicate = threads.some(
      (thread) => thread.environmentId === environmentId && thread.threadId === threadId,
    );
    if (!duplicate) threads.push({ environmentId, threadId });
  }
  return { threads };
}

export function canCompareThreadCount(count: number): boolean {
  return count >= COMPARE_MIN_THREADS && count <= COMPARE_MAX_THREADS;
}

export function compareSearchFor(refs: ReadonlyArray<ScopedThreadRef>): CompareSearch {
  return {
    threads: refs
      .slice(0, COMPARE_MAX_THREADS)
      .map(({ environmentId, threadId }) => ({ environmentId, threadId })),
  };
}

export function compareRefsFromSearch(search: CompareSearch): ScopedThreadRef[] {
  return search.threads.map(({ environmentId, threadId }) =>
    scopeThreadRef(environmentId as EnvironmentId, threadId as ThreadId),
  );
}

type CompareStatus = "working" | "failed" | "stopped" | "finished";

const WORKING_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

export function compareStatusOf(thread: EnvironmentThreadShell): CompareStatus {
  const status = thread.latestRun?.status;
  if (status !== undefined && WORKING_RUN_STATUSES.has(status)) return "working";
  if (status === "failed") return "failed";
  if (status === "interrupted" || status === "cancelled" || status === "rolled_back") {
    return "stopped";
  }
  return "finished";
}

export function compareDurationMs(thread: EnvironmentThreadShell): number | null {
  const run = thread.latestRun;
  if (!run?.startedAt || !run.completedAt) return null;
  const elapsed = Date.parse(run.completedAt) - Date.parse(run.startedAt);
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null;
}

/** The thread's last finished assistant message, read from its full turn items. */
export function compareReplyText(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
): string | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const { item } = items[index]!;
    if (item.type === "assistant_message" && !item.streaming && item.text.trim() !== "") {
      return item.text;
    }
  }
  return null;
}

interface CompareChangedFiles {
  readonly count: number;
  readonly additions: number;
  readonly deletions: number;
}

interface CompareCheckpoint {
  readonly status: string;
  readonly checkpointTurnCount: number;
  readonly files: ReadonlyArray<{ readonly additions: number; readonly deletions: number }>;
  readonly filesTotal?: CompareChangedFiles;
}

/** The files the thread's latest turn changed, which is the reply the column shows. */
export function compareChangedFiles(
  checkpoints: ReadonlyArray<CompareCheckpoint>,
): CompareChangedFiles | null {
  let latest: CompareCheckpoint | null = null;
  for (const checkpoint of checkpoints) {
    if (latest === null || checkpoint.checkpointTurnCount >= latest.checkpointTurnCount) {
      latest = checkpoint;
    }
  }
  if (latest === null || latest.status !== "ready") return null;
  if (latest.filesTotal !== undefined) return latest.filesTotal;
  return {
    count: latest.files.length,
    additions: latest.files.reduce((sum, file) => sum + file.additions, 0),
    deletions: latest.files.reduce((sum, file) => sum + file.deletions, 0),
  };
}
