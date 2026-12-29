import type { EnvironmentId } from "@sparky/contracts";
import { Atom } from "effect/reactivity";

import { isDesktopLocalConnectionTarget } from "../connection/desktopLocal";
import { environmentPresentations } from "./presentation";
import { liveShellEnvironmentIdsAtom } from "./shell";
import { primaryServerSettingsAtom } from "./server";
import { environmentThreadShells } from "./threads";

/** The version the user chose to install once agents finish, or null. */
export const desktopUpdateInstallWaitAtom = Atom.make<string | null>(null);

const WORKING_RUN_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
]);

/**
 * `waiting` covers a run waiting on the user or on another thread, so it does not count. The
 * subagent count covers a parent that has finished its turn while its subagents still run.
 */
function threadIsWorking(thread: {
  readonly runtime: { readonly status: string } | null;
  readonly blockedOnThreadWait?: boolean;
  readonly runningSubagentCount?: number;
}): boolean {
  if ((thread.runningSubagentCount ?? 0) > 0) return true;
  if (thread.blockedOnThreadWait === true) return false;
  return thread.runtime !== null && WORKING_RUN_STATUSES.has(thread.runtime.status);
}

/**
 * Whether agents on this machine are working. "unknown" when a machine-local environment is not
 * live yet, so the update installs as it did before this setting existed.
 */
export const localAgentStateAtom = Atom.make((get): "working" | "idle" | "unknown" => {
  const live = get(liveShellEnvironmentIdsAtom);
  const localIds = new Set<EnvironmentId>();
  for (const [environmentId, presentation] of get(environmentPresentations.presentationsAtom)) {
    const target = presentation.entry.target;
    if (target._tag === "PrimaryConnectionTarget" || isDesktopLocalConnectionTarget(target)) {
      localIds.add(environmentId);
    }
  }
  if (localIds.size === 0 || [...localIds].some((id) => !live.has(id))) return "unknown";
  const working = get(environmentThreadShells.quietThreadShellsAtom).some(
    (thread) => localIds.has(thread.environmentId) && threadIsWorking(thread),
  );
  return working ? "working" : "idle";
});
