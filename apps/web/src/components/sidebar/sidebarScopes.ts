import type { EnvironmentId, ScopedProjectRef } from "@sparky/contracts";
import {
  filterVisibleThreadListThreads,
  type VisibleThreadListThread,
} from "@sparky/client-runtime/state/thread-list";

import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";

/** A scope is one environment's project groups; the key for all projects is `"all"`. */
export type SidebarScopeKey = EnvironmentId | "all";

export interface SidebarScope {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** This machine's scope. The other scopes are the other connected environments. */
  readonly personal: boolean;
  /** The project groups the scope lists. Choosing the scope selects exactly these. */
  readonly projectKeys: readonly string[];
  readonly count: number;
}

/**
 * One scope per environment that holds a project group, with this machine first. A group that
 * spans two environments is listed under both. Counts use the same visibility rules as the list.
 */
export function deriveSidebarScopes(input: {
  readonly groups: readonly SidebarProjectSnapshot[];
  readonly threads: readonly VisibleThreadListThread[];
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly environmentLabel: (environmentId: EnvironmentId) => string | undefined;
  readonly personalLabel: string;
}): { readonly scopes: readonly SidebarScope[]; readonly allCount: number } {
  const groupsByEnvironment = new Map<EnvironmentId, SidebarProjectSnapshot[]>();
  for (const group of input.groups) {
    for (const ref of group.memberProjectRefs) {
      const groups = groupsByEnvironment.get(ref.environmentId) ?? [];
      if (!groups.includes(group)) groups.push(group);
      groupsByEnvironment.set(ref.environmentId, groups);
    }
  }

  const countThreads = (refs: readonly ScopedProjectRef[] | null) =>
    filterVisibleThreadListThreads(input.threads, {
      scopedProjectKeys:
        refs === null ? null : new Set(refs.map((ref) => `${ref.environmentId}:${ref.projectId}`)),
      delegatedUnderParent: input.delegatedUnderParent,
    }).length;

  const environments = [...groupsByEnvironment].sort(
    ([left], [right]) =>
      Number(right === input.primaryEnvironmentId) - Number(left === input.primaryEnvironmentId),
  );
  const scopes = environments.map(([environmentId, groups]) => {
    const personal = environmentId === input.primaryEnvironmentId;
    return {
      environmentId,
      label: personal
        ? input.personalLabel
        : (input.environmentLabel(environmentId) ?? environmentId),
      personal,
      projectKeys: groups.map((group) => group.projectKey),
      count: countThreads(groups.flatMap((group) => group.memberProjectRefs)),
    };
  });
  return {
    scopes,
    // `groups` leaves out archived projects, but the unscoped list still shows their threads.
    allCount: countThreads(null),
  };
}

/**
 * The scope the stored project keys name. No keys is all projects; keys that match one scope's
 * groups exactly is that scope; any other selection, such as one picked from the project menu,
 * names no scope.
 */
export function selectedSidebarScope(
  keys: readonly string[],
  scopes: readonly SidebarScope[],
): SidebarScopeKey | null {
  if (keys.length === 0) return "all";
  const wanted = new Set(keys);
  const match = scopes.find(
    (scope) =>
      scope.projectKeys.length === wanted.size && scope.projectKeys.every((key) => wanted.has(key)),
  );
  return match?.environmentId ?? null;
}
