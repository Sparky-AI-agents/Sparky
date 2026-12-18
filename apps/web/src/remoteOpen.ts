import type { EnvironmentId } from "@sparky/contracts";

/**
 * This app opens files only on the machine it runs on. Remote editor links were removed with
 * remote environments, so every environment resolves to local execution.
 */
export interface RemoteOpenState {
  readonly mode: "local-exec";
}

export type RemoteOpenMode = RemoteOpenState["mode"];

export interface RemoteOpenResolution {
  readonly state: RemoteOpenState;
  readonly isResolved: boolean;
}

const LOCAL_EXEC: RemoteOpenState = { mode: "local-exec" };
const RESOLVED_LOCAL: RemoteOpenResolution = { state: LOCAL_EXEC, isResolved: true };
const UNRESOLVED_LOCAL: RemoteOpenResolution = { state: LOCAL_EXEC, isResolved: false };

export function useRemoteOpenResolution(environmentId: EnvironmentId | null): RemoteOpenResolution {
  return environmentId === null ? UNRESOLVED_LOCAL : RESOLVED_LOCAL;
}

export function useRemoteOpenState(environmentId: EnvironmentId | null): RemoteOpenState {
  return useRemoteOpenResolution(environmentId).state;
}
