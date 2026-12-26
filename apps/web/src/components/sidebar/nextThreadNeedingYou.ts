import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@sparky/client-runtime/state/thread-status";
import { Atom } from "effect/reactivity";
import type { SidebarThreadSummary } from "~/types";

/** Set by the mounted sidebar, which owns the order. Null when no other thread needs the user. */
export const openNextThreadNeedingYouAtom = Atom.make<{ readonly run: () => void } | null>(
  null,
).pipe(Atom.keepAlive);

/**
 * Whether a thread's row asks the user to act: an answer, an approval, a step outside the thread,
 * a failure they have not seen, or a finished result they have not read. Callers drop archived,
 * settled and snoozed threads, which the sidebar lists already leave out.
 */
export function threadNeedsYou(
  thread: SidebarThreadSummary,
  lastVisitedAt: string | undefined,
): boolean {
  const row = { ...thread, lastVisitedAt };
  const status = resolveThreadListRowStatus(row);
  return (
    status === "approval" ||
    status === "input" ||
    status === "action" ||
    status === "failed" ||
    (status === "ready" && hasUnseenCompletion(row))
  );
}

/**
 * The thread after `currentKey` in `rows`, wrapping to the top. With no open thread in `rows`,
 * the search starts at the top. Returns null when no other row needs the user.
 */
export function resolveNextThreadNeedingYou<T>(
  rows: ReadonlyArray<{ readonly item: T; readonly key: string; readonly needsYou: boolean }>,
  currentKey: string | null,
): T | null {
  const start = currentKey === null ? -1 : rows.findIndex((row) => row.key === currentKey);
  for (let step = 1; step <= rows.length; step += 1) {
    const row = rows[(start + step + rows.length) % rows.length];
    if (row?.needsYou && row.key !== currentKey) return row.item;
  }
  return null;
}
