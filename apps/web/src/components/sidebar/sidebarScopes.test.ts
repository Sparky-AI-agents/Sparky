import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@sparky/contracts";
import { filterVisibleThreadListThreads } from "@sparky/client-runtime/state/thread-list";
import { pickableProjectGroups } from "@sparky/client-runtime/state/project-grouping";
import { describe, expect, it } from "vite-plus/test";

import {
  buildSidebarProjectSnapshots,
  resolveSidebarProjectScope,
} from "../../sidebarProjectGrouping";
import type { Project } from "../../types";
import { deriveSidebarScopes, selectedSidebarScope } from "./sidebarScopes";

const personalId = EnvironmentId.make("env-personal");
const teamId = EnvironmentId.make("env-team");
const settings = {
  sidebarProjectGroupingMode: "repository" as const,
  sidebarProjectGroupingOverrides: {},
};

function makeProject(
  environmentId: EnvironmentId,
  id: string,
  title: string,
  archivedAt: string | null = null,
): Project {
  return {
    id: ProjectId.make(id),
    environmentId,
    title,
    workspaceRoot: `/work/${title}`,
    repositoryIdentity: null,
    defaultModelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5-codex" },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    archivedAt,
    scripts: [],
  };
}

function makeThread(environmentId: EnvironmentId, projectId: string, id: string, archived = false) {
  return {
    environmentId,
    id: ThreadId.make(id),
    projectId,
    archivedAt: archived ? "2026-01-02T00:00:00.000Z" : null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
  };
}

const allProjectGroups = buildSidebarProjectSnapshots({
  projects: [
    makeProject(personalId, "p-notes", "notes"),
    makeProject(personalId, "p-app", "scratch-app"),
    makeProject(teamId, "p-site", "site"),
    makeProject(personalId, "p-old", "old-app", "2026-01-03T00:00:00.000Z"),
  ],
  settings,
  primaryEnvironmentId: personalId,
  resolveEnvironmentLabel: (environmentId) => (environmentId === teamId ? "Team server" : null),
});
// As Sidebar passes them: the scope buttons leave out archived projects.
const groups = pickableProjectGroups(allProjectGroups);
const threads = [
  makeThread(personalId, "p-notes", "t1"),
  makeThread(personalId, "p-notes", "t2"),
  makeThread(personalId, "p-notes", "t3", true),
  makeThread(personalId, "p-app", "t4"),
  makeThread(teamId, "p-site", "t5"),
  makeThread(teamId, "p-site", "t6"),
  makeThread(teamId, "p-site", "t7"),
  makeThread(personalId, "p-old", "t8"),
];

const { scopes, allCount } = deriveSidebarScopes({
  groups,
  threads,
  delegatedUnderParent: new Set(),
  primaryEnvironmentId: personalId,
  environmentLabel: (environmentId) => (environmentId === teamId ? "Team server" : undefined),
  personalLabel: "Personal",
});

/** The threads the sidebar lists under a stored project scope, as the list filters them. */
function listedThreadCount(keys: readonly string[]) {
  const { projectGroups } = resolveSidebarProjectScope({
    groups: allProjectGroups,
    keys,
    settings,
  });
  const scopedProjectKeys =
    projectGroups.length === 0
      ? null
      : new Set(
          projectGroups.flatMap((group) =>
            group.memberProjectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`),
          ),
        );
  return filterVisibleThreadListThreads(threads, { scopedProjectKeys }).length;
}

describe("sidebar scopes", () => {
  it("lists this machine first and counts its threads, then the other environment", () => {
    expect(scopes.map((scope) => [scope.label, scope.personal, scope.count])).toEqual([
      ["Personal", true, 3],
      ["Team server", false, 3],
    ]);
  });

  it("choosing a scope shows only its projects, with the same count the scope shows", () => {
    const personal = scopes[0]!;
    const team = scopes[1]!;

    const personalProjects = resolveSidebarProjectScope({
      groups: allProjectGroups,
      keys: personal.projectKeys,
      settings,
    }).projectGroups.map((group) => group.displayName);
    expect(personalProjects.sort()).toEqual(["notes", "scratch-app"]);
    expect(listedThreadCount(personal.projectKeys)).toBe(personal.count);

    const teamProjects = resolveSidebarProjectScope({
      groups: allProjectGroups,
      keys: team.projectKeys,
      settings,
    }).projectGroups.map((group) => group.displayName);
    expect(teamProjects).toEqual(["site"]);
    expect(listedThreadCount(team.projectKeys)).toBe(team.count);
  });

  it("all projects counts every listed thread, including an archived project's", () => {
    expect(allCount).toBe(7);
    expect(listedThreadCount([])).toBe(allCount);
    expect(selectedSidebarScope([], scopes)).toBe("all");
  });

  it("marks the scope whose projects are chosen, and no scope for a custom selection", () => {
    expect(selectedSidebarScope(scopes[1]!.projectKeys, scopes)).toBe(teamId);
    expect(selectedSidebarScope([scopes[0]!.projectKeys[0]!], scopes)).toBeNull();
  });
});
