import { assert, it } from "@effect/vitest";
import { COMMANDER_THREAD_ID, EnvironmentId, ProjectId, ProviderInstanceId } from "@sparky/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import { descriptorOf } from "../../../../testkit/EnvironmentDescriptor.ts";
import * as Schedules from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as ThreadHandlers from "./handlers.ts";
import { ThreadToolkit } from "./tools.ts";

const environment = descriptorOf("thread-run-now-test", "Run-now test");

const layerCore = McpToolkitSupport.makeMcpTestBaseLayer({
  prefix: "sparky-mcp-thread-run-now-test-",
  name: "mcp-thread-run-now-test",
  environmentDescriptor: environment,
});

const commanderScope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("thread-run-now-test"),
  requestNamespace: "client",
  thread: undefined,
  client: {
    sessionId: "commander",
    label: "Commander",
    access: "full-access",
    senderThread: {
      environmentId: EnvironmentId.make("thread-run-now-test"),
      threadId: COMMANDER_THREAD_ID,
      title: "Commander",
    },
  },
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
};

const taskInput = {
  title: "Scheduled review",
  prompt: "Review",
  projectId: ProjectId.make("project"),
  schedule: { type: "interval", everyMs: 60_000 },
  enabled: true,
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
  runtimeMode: "full-access",
  interactionMode: "default",
} as const;

it.effect(
  "a Commander-driven caller runs its own tasks and marks them, and cannot run a task the user chose",
  () =>
    Effect.scoped(Effect.gen(function* () {
      // One layer build, so the seeded tasks and the handler share a database.
      const built = yield* Layer.build(
        McpToolAccess.HandlersLayer.layer(ThreadHandlers.layer).pipe(
          Layer.provideMerge(
            Layer.succeed(McpInvocationContext.McpInvocationContext, commanderScope),
          ),
          Layer.provideMerge(layerCore),
        ),
      );
      const real = Context.get(built, Schedules.ScheduledTaskService);
      const { task: userChosen } = yield* real.upsert({ ...taskInput, threadMode: "fresh_session" });
      const { task: ownTask } = yield* real.upsert({ ...taskInput, threadMode: "new_thread" });
      const runs: Array<Parameters<typeof real.runNow>[0]> = [];
      const spied = Context.add(
        built,
        Schedules.ScheduledTaskService,
        Schedules.ScheduledTaskService.of({
          ...real,
          runNow: (input) => {
            runs.push(input);
            return real.runNow(input);
          },
        }),
      );
      const toolkit = yield* ThreadToolkit.pipe(Effect.provideContext(built));
      const runNow = (taskId: string) =>
        toolkit
          .handle("run_scheduled_task_now", { taskId })
          .pipe(Stream.unwrap, Stream.runCollect, Effect.provideContext(spied));

      // The refusal is an encoded failure result, not a failed effect.
      const refused = JSON.stringify(yield* runNow(userChosen.id));
      assert.include(refused, "\"isFailure\":true");
      assert.include(refused, "This task runs in a thread the user chose");
      assert.isEmpty(runs);

      yield* Effect.exit(runNow(ownTask.id));
      assert.lengthOf(runs, 1);
      assert.deepInclude(runs[0], { id: ownTask.id, startedByCommander: true });
    })),
);
