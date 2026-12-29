import { scopeThreadRef } from "@sparky/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@sparky/client-runtime/state/runtime";
import type { ScopedThreadRef, ThreadId } from "@sparky/contracts";
import { useRouter } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";

import { useClosedViewStore } from "../closedViewStore";
import { toastManager } from "../components/ui/toast";
import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { readThreadShell } from "../state/entities";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { useStableCallback } from "./useStableCallback";

/**
 * Turns a side chat into a normal chat. On success its tab leaves the parent's panel and the chat
 * opens full size. Closing that tab goes through the store, not the side-chat delete path.
 */
export function usePromoteSideChat() {
  const m = useMessages();
  const router = useRouter();
  const promote = useOrchestrationCommand(threadEnvironment.promoteSideChat, {
    reportFailure: false,
  });
  return useStableCallback(async (threadRef: ScopedThreadRef) => {
    const parentThreadId = readThreadShell(threadRef)?.lineage.parentThreadId ?? null;
    const result = await promote({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    });
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: m(msg("Could not move side chat to the main list")),
        ...(error instanceof Error ? { description: error.message } : {}),
      });
      return;
    }
    if (parentThreadId !== null) {
      closeSideChatTab(threadRef, parentThreadId);
    }
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  });
}

function closeSideChatTab(threadRef: ScopedThreadRef, parentThreadId: ThreadId) {
  const parentRef = scopeThreadRef(threadRef.environmentId, parentThreadId);
  const store = useRightPanelStore.getState();
  const { surfaces } = selectThreadRightPanelState(store.byThreadKey, parentRef);
  for (const surface of surfaces) {
    if (surface.kind !== "thread" || surface.threadId !== threadRef.threadId) continue;
    store.closeSurface(parentRef, surface.id);
    // A promoted chat is no longer a closed side chat to bring back as a tab.
    useClosedViewStore.getState().forget({ kind: "panel-tab", threadRef: parentRef, surface });
  }
}
