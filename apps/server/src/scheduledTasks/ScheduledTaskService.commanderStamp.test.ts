import { expect, it } from "@effect/vitest";
import { ScheduledTaskUpsertInput } from "@sparky/contracts";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import { makeScheduledTaskServiceLayer } from "../../testkit/ScheduledTaskHarness.ts";
import { ServerActivation } from "../serverActivation.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";

const decodeInput = Schema.decodeUnknownEffect(ScheduledTaskUpsertInput);
const input = {
  title: "Weekly review",
  prompt: "Review the open pull requests.",
  enabled: true,
  projectId: "project-commander-stamp",
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: "codex", model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  schedule: { type: "interval", everyMs: 7_200_000 },
} as const;

/** Records, for each launch, whether the Commander started it, then fails the launch so no provider starts. */
const recordingLayer = (launched: Ref.Ref<ReadonlyArray<boolean>>) =>
  makeScheduledTaskServiceLayer({
    decorateLaunch: (real) => ({
      ...real,
      launch: (launch) =>
        Ref.update(launched, (all) => [...all, launch.startedByCommander === true]).pipe(
          Effect.andThen(Effect.die("synthetic dispatch failure")),
        ),
      isNonGitProject: () => Effect.succeed(false),
    }),
  });

it.effect(
  "a schedule the Commander saves stays stamped through a later save, and its runs are the Commander's",
  () =>
    Effect.gen(function* () {
      const launched = yield* Ref.make<ReadonlyArray<boolean>>([]);
      yield* TestClock.setTime(Date.parse("2026-09-09T12:00:00.000Z"));
      yield* Effect.gen(function* () {
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        const created = yield* service.upsert(
          yield* decodeInput({ ...input, commandId: "stamp-1", startedByCommander: true }),
        );
        expect(created.task.startedByCommander).toBe(true);

        // A later save from the user's form has no stamp and keeps it.
        const edited = yield* service.upsert(
          yield* decodeInput({
            ...input,
            id: created.task.id,
            commandId: "stamp-2",
            title: "Weekly",
          }),
        );
        expect(edited.task.startedByCommander).toBe(true);

        yield* service.runNow({ id: created.task.id });
        expect(yield* Ref.get(launched)).toEqual([true]);
      }).pipe(
        Effect.provide(recordingLayer(launched)),
        Effect.provideService(ServerActivation, Effect.never),
      );
    }),
);

it.effect(
  "a user's own schedule runs unstamped, and a run-now the Commander starts launches its thread as the Commander's without stamping the task",
  () =>
    Effect.gen(function* () {
      const launched = yield* Ref.make<ReadonlyArray<boolean>>([]);
      yield* TestClock.setTime(Date.parse("2026-09-09T12:00:00.000Z"));
      yield* Effect.gen(function* () {
        const service = yield* ScheduledTaskService.ScheduledTaskService;
        const created = yield* service.upsert(
          yield* decodeInput({ ...input, commandId: "user-own" }),
        );
        expect(created.task.startedByCommander).toBeUndefined();

        yield* service.runNow({ id: created.task.id });
        yield* service.runNow({ id: created.task.id, startedByCommander: true });
        expect(yield* Ref.get(launched)).toEqual([false, true]);

        const stored = (yield* service.list()).tasks.find((task) => task.id === created.task.id);
        expect(stored?.startedByCommander).toBeUndefined();
      }).pipe(
        Effect.provide(recordingLayer(launched)),
        Effect.provideService(ServerActivation, Effect.never),
      );
    }),
);
