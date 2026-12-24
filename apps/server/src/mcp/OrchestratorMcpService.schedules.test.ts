import { expect, it } from "@effect/vitest";
import {
  COMMANDER_THREAD_ID,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
} from "@sparky/contracts";
import * as Effect from "effect/Effect";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { descriptorOf } from "../../testkit/EnvironmentDescriptor.ts";
import * as Schedules from "../scheduledTasks/ScheduledTaskService.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";
import * as Mcp from "./OrchestratorMcpService.ts";

const environment = descriptorOf("schedule-test", "Schedule test");

const layerCore = McpToolkitSupport.makeMcpTestBaseLayer({
  prefix: "sparky-mcp-schedules-test-",
  name: "mcp-schedules-test",
  environmentDescriptor: environment,
});

const client: McpInvocationScope = {
  environmentId: EnvironmentId.make("schedule-test"),
  requestNamespace: "client",
  thread: undefined,
  client: { sessionId: "client", label: "Test", access: "full-access" },
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
};

const commanderClient: McpInvocationScope = {
  ...client,
  client: {
    sessionId: "commander",
    label: "Commander",
    access: "full-access",
    senderThread: {
      environmentId: EnvironmentId.make("schedule-test"),
      threadId: COMMANDER_THREAD_ID,
      title: "Commander",
    },
  },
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

const fixture = Effect.gen(function* () {
  const schedules = yield* Schedules.ScheduledTaskService;
  const { task } = yield* schedules.upsert(taskInput);
  return { schedules, id: task.id };
});

it.effect("an MCP edit cannot recreate a concurrently deleted schedule", () =>
  Effect.gen(function* () {
    const { schedules, id } = yield* fixture;
    const editing = Schedules.ScheduledTaskService.of({
      ...schedules,
      list: () => schedules.list().pipe(Effect.tap(() => schedules.delete({ id }))),
    });
    const result = yield* Mcp.OrchestratorMcpService.pipe(
      Effect.flatMap((mcp) =>
        mcp.updateScheduledTask(client, { scheduledTaskId: id, enabled: false }),
      ),
      Effect.provide(Mcp.layer),
      Effect.provideService(Schedules.ScheduledTaskService, editing),
      Effect.result,
    );
    expect((yield* schedules.list()).tasks).toEqual([]);
    expect(result._tag).toBe("Failure");
  }).pipe(Effect.provide(layerCore)),
);

it.effect("a Commander-driven caller cannot bind a new schedule to a thread", () =>
  Effect.gen(function* () {
    const schedules = yield* Schedules.ScheduledTaskService;
    const error = yield* Mcp.OrchestratorMcpService.pipe(
      Effect.flatMap((mcp) =>
        mcp.scheduleTask(commanderClient, {
          projectId: ProjectId.make("project"),
          prompt: "Review",
          schedule: { type: "interval", everyMs: 60_000 },
          bindToCurrentThread: true,
        }),
      ),
      Effect.provide(Mcp.layer),
      Effect.flip,
    );
    expect(error.code).toBe("invalid_request");
    expect((yield* schedules.list()).tasks).toEqual([]);
  }).pipe(Effect.provide(layerCore)),
);

it.effect(
  "a Commander-driven caller cannot edit a schedule that runs in a thread the user chose",
  () =>
    Effect.gen(function* () {
      const schedules = yield* Schedules.ScheduledTaskService;
      const { task } = yield* schedules.upsert({ ...taskInput, threadMode: "fresh_session" });
      const error = yield* Mcp.OrchestratorMcpService.pipe(
        Effect.flatMap((mcp) =>
          mcp.updateScheduledTask(commanderClient, { scheduledTaskId: task.id, enabled: false }),
        ),
        Effect.provide(Mcp.layer),
        Effect.flip,
      );
      expect(error.code).toBe("invalid_request");
      expect((yield* schedules.list()).tasks.find((item) => item.id === task.id)?.enabled).toBe(
        true,
      );
    }).pipe(Effect.provide(layerCore)),
);
