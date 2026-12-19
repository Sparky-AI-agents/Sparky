import { EnvironmentId, ProjectId, ThreadId } from "@sparky/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { partitionThreadList } from "./threadList.ts";

function shell(id: string, snoozedUntil: string | null): EnvironmentThreadShell {
  const thread: Partial<EnvironmentThreadShell> = {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("env-a"),
    projectId: ProjectId.make("project-a"),
    title: id,
    updatedAt: "2026-04-10T00:00:00.000Z",
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    snoozedUntil,
  };
  return thread as EnvironmentThreadShell;
}

describe("partitionThreadList", () => {
  it("keeps a Commander thread out of Working, Snoozed and Settled", () => {
    const commander = {
      ...shell("commander", "2026-04-12T09:00:00.000Z"),
      settledOverride: "settled",
      commander: { name: "Ada" },
    } as unknown as EnvironmentThreadShell;
    const partition = partitionThreadList({
      threads: [commander, shell("worker", null)],
      now: "2026-04-10T12:00:00.000Z",
      workingShelfEnabled: true,
      isWorking: () => true,
    });

    expect(partition.activeThreads.map((thread) => thread.id)).toEqual(["commander"]);
    expect(partition.workingThreads.map((thread) => thread.id)).toEqual(["worker"]);
    expect(partition.snoozedThreads).toEqual([]);
    expect(partition.settledThreads).toEqual([]);
  });

  it("orders snoozed threads by wake time, missing or invalid wakes first, ties in input order", () => {
    const partition = partitionThreadList({
      threads: [
        shell("late", "2026-04-12T09:00:00.000Z"),
        shell("tie-a", "2026-04-11T09:00:00.000Z"),
        shell("invalid", "not a date"),
        shell("early", "2026-04-10T13:00:00.000Z"),
        shell("tie-b", "2026-04-11T09:00:00.000Z"),
        shell("missing", null),
      ],
      now: "2026-04-10T12:00:00.000Z",
      overrideThread: (thread) => ({ section: "snoozed", thread }),
    });

    expect(partition.snoozedThreads.map((thread) => thread.id)).toEqual([
      "invalid",
      "missing",
      "early",
      "tie-a",
      "tie-b",
      "late",
    ]);
  });
});
