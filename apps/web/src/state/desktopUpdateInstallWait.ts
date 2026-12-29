import type { EnvironmentThreadShell } from "@sparky/client-runtime/state/shell";
import {
  backgroundWorkHoldsCompletion,
  isPullRequestWatchTask,
} from "@sparky/shared/orchestrationV2PendingBackgroundWork";
import { Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { liveShellEnvironmentIdsAtom } from "./shell";
import { environmentThreadShells, localKeepAliveEnvironmentIds } from "./threads";

/** The version the user chose to install once agents finish, or null. */
export const desktopUpdateInstallWaitAtom = Atom.make<string | null>(null);

const WORKING_RUN_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
]);

/**
 * `waiting` covers a run waiting on the user or on another thread, so it does not count. A parent
 * that has finished its turn still works while its subagents or awaited background work run. A
 * pull request watch is the server's and survives a restart.
 */
function threadIsWorking(thread: EnvironmentThreadShell): boolean {
  if ((thread.runningSubagentCount ?? 0) > 0) return true;
  const restartKills = thread.pendingBackgroundTasks.filter(
    (task) => !task.needsUserAction && !isPullRequestWatchTask(task),
  );
  if (backgroundWorkHoldsCompletion(restartKills)) return true;
  if (thread.blockedOnThreadWait === true) return false;
  return thread.runtime !== null && WORKING_RUN_STATUSES.has(thread.runtime.status);
}

/** Whether agents on this machine are working. "unknown" when a local environment is not live. */
export const localAgentStateAtom = Atom.make((get): "working" | "idle" | "unknown" => {
  const live = get(liveShellEnvironmentIdsAtom);
  const localIds = new Set(localKeepAliveEnvironmentIds(get(environmentCatalog.catalogValueAtom)));
  if (localIds.size === 0 || [...localIds].some((id) => !live.has(id))) return "unknown";
  // Every thread, including those a tag filter hides from lists.
  const working = get(environmentThreadShells.threadShellsAtom).some(
    (thread) => localIds.has(thread.environmentId) && threadIsWorking(thread),
  );
  return working ? "working" : "idle";
});
