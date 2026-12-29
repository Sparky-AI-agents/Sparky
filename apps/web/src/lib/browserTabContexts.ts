import type {
  BrowserTabContextRecord,
  PreviewSessionSnapshot,
  ScopedThreadRef,
} from "@sparky/contracts";
import { browserTabContextRecord } from "@sparky/shared/composerContextReferences";

import { readThreadPreviewState } from "~/previewStateStore";

/** The chip for one open tab of `ref`'s thread, titled and addressed as the tab shows it now. */
export function browserTabContextForSession(
  ref: ScopedThreadRef,
  session: PreviewSessionSnapshot,
): BrowserTabContextRecord {
  const status = session.navStatus;
  return browserTabContextRecord({
    environmentId: ref.environmentId,
    threadId: ref.threadId,
    tabId: session.tabId,
    title: status._tag === "Idle" ? null : status.title,
    url: status._tag === "Idle" ? "" : status.url,
  });
}

/**
 * Marks the tabs the agent can use when a message goes to `ref`: the tab is open in that thread,
 * so the preview tools find it. Other tabs, and a send to new threads (`null`), stay title and
 * address only.
 */
export function browserTabContextsForSend(
  records: ReadonlyArray<BrowserTabContextRecord>,
  ref: ScopedThreadRef | null,
): BrowserTabContextRecord[] {
  const state = ref && readThreadPreviewState(ref);
  return records.map(({ reachable: _previous, ...record }): BrowserTabContextRecord =>
    record.threadId === ref?.threadId &&
    record.environmentId === ref.environmentId &&
    state?.sessions[record.tabId] &&
    !state.closingTabIds.has(record.tabId)
      ? { ...record, reachable: true }
      : record,
  );
}
