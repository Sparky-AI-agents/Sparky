import { createFileRoute, redirect } from "@tanstack/react-router";

import { useRightPanelStore } from "../rightPanelStore";
import { resolveThreadRouteTarget } from "../threadRoutes";

// _chat owns ChatView; omitting component avoids fetching an empty code-split chunk on entry.
export const Route = createFileRoute("/_chat/$environmentId/$threadId")({
  // A copied design link names its design here; the panel store then remembers it, not the URL.
  beforeLoad: ({ location, params }) => {
    const designId = new URLSearchParams(location.searchStr).get("design");
    const target = resolveThreadRouteTarget(params);
    if (!designId || target?.kind !== "server") return;
    const panel = useRightPanelStore.getState();
    panel.open(target.threadRef, "design");
    panel.selectDesign(target.threadRef, designId);
    throw redirect({ to: "/$environmentId/$threadId", params, replace: true });
  },
});
