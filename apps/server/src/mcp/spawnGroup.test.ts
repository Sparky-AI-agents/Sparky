import { COMMANDER_THREAD_GROUP, ThreadId, type ThreadGroup } from "@sparky/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import type * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";
import { groupSpawnedThread } from "./spawnGroup.ts";

const parentId = ThreadId.make("spawn-parent");
const teamGroup: ThreadGroup = { id: "spawn-team", name: "Team" };

// The launch only reads its parent here. Any write to the parent fails the test.
const threadsWithParentIn = (group: ThreadGroup | null) =>
  ({
    getThreadShell: () => Effect.succeed({ id: parentId, group }),
    dispatch: () => Effect.die("the launch wrote to its parent"),
  }) as unknown as ThreadManagement.ThreadManagementService["Service"];

const scope = (threadGroups: boolean) => ({ threadGroups }) as unknown as McpInvocationScope;

const launchFrom = (threadGroups: boolean, group: ThreadGroup | null) =>
  Effect.gen(function* () {
    const joined: ThreadGroup[] = [];
    yield* groupSpawnedThread(scope(threadGroups), threadsWithParentIn(group), parentId, (join) =>
      Effect.sync(() => joined.push(join)),
    );
    return joined;
  });

it.effect("a thread launched from the Commander's group joins it with Labs off", () =>
  Effect.gen(function* () {
    assert.deepEqual(yield* launchFrom(false, COMMANDER_THREAD_GROUP), [COMMANDER_THREAD_GROUP]);
  }),
);

it.effect(
  "a thread launched from the Commander's group joins it with Labs on, and makes no group",
  () =>
    Effect.gen(function* () {
      assert.deepEqual(yield* launchFrom(true, COMMANDER_THREAD_GROUP), [COMMANDER_THREAD_GROUP]);
    }),
);

it.effect("a thread launched from another group joins nothing while Labs is off", () =>
  Effect.gen(function* () {
    assert.deepEqual(yield* launchFrom(false, teamGroup), []);
    assert.deepEqual(yield* launchFrom(false, null), []);
  }),
);
