import type { EnvironmentId } from "@sparky/contracts";

import { useConnectedEnvironmentIds, useEnvironment } from "../../state/environments";

/**
 * How this client opens an agent's thread on `environmentId` from a run on `viaEnvironmentId`.
 * Only the client's own connected environments can be opened; links to other machines were
 * removed, so a thread elsewhere is unavailable.
 */
export function useWorkflowThreadOpen(
  viaEnvironmentId: EnvironmentId,
  environmentId: EnvironmentId,
): { readonly open: "own" | "unavailable"; readonly label: string | null } {
  const own = useEnvironment(environmentId);
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const open = own !== null && connected ? "own" : "unavailable";
  void viaEnvironmentId;
  return { open, label: own?.label ?? null };
}
