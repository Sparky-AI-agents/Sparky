import type { EnvironmentThreadShell } from "@sparky/client-runtime/state/models";
import { resolveThreadListRowStatus } from "@sparky/client-runtime/state/threadStatus";

export type JobStatus = "needs-you" | "failed" | "checks-failed" | "working" | "checks" | "done";

/** Needing attention sorts first; done sorts last. */
const JOB_STATUS_RANK: Record<JobStatus, number> = {
  "needs-you": 0,
  failed: 1,
  "checks-failed": 1,
  working: 2,
  checks: 3,
  done: 4,
};

/** A job's pull request: its open one, else the first one it has. */
export function jobPullRequest(thread: Pick<EnvironmentThreadShell, "pullRequests">) {
  return (
    thread.pullRequests.find((link) => link.snapshot?.state === "open") ??
    thread.pullRequests[0] ??
    null
  );
}

function resolveJobStatus(thread: EnvironmentThreadShell): JobStatus {
  const status = resolveThreadListRowStatus(thread);
  if (
    status === "approval" ||
    status === "input" ||
    status === "action" ||
    status === "request"
  ) {
    return "needs-you";
  }
  if (status === "failed" || status === "limited") return "failed";
  // An idle runtime is a job that finished its turn; a running one is still at work.
  const finished =
    status === "ready" || (status === "waiting" && thread.runtime?.status !== "running");
  if (!finished) return "working";
  const checks = jobPullRequest(thread)?.snapshot?.checksState;
  if (checks === "failing") return "checks-failed";
  return checks === "pending" ? "checks" : "done";
}

/** The worker threads a Commander leads: the ones in its group, besides the Commander itself. */
export function commanderWorkers(
  commander: Pick<EnvironmentThreadShell, "id" | "environmentId" | "group">,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<EnvironmentThreadShell> {
  const groupId = commander.group?.id;
  if (groupId === undefined) return [];
  return threads.filter(
    (thread) =>
      thread.environmentId === commander.environmentId &&
      thread.id !== commander.id &&
      thread.group?.id === groupId,
  );
}

/** Unsettled jobs, most urgent first, and the settled ones apart under Done. */
export function splitJobs(workers: ReadonlyArray<EnvironmentThreadShell>) {
  const rows = workers.map((thread) => ({ thread, status: resolveJobStatus(thread) }));
  const open = rows
    .filter((row) => row.thread.settledOverride !== "settled")
    .toSorted((left, right) => JOB_STATUS_RANK[left.status] - JOB_STATUS_RANK[right.status]);
  const done = rows.filter((row) => row.thread.settledOverride === "settled");
  return { open, done };
}
