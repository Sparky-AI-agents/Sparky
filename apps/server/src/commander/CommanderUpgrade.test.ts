import { assert, it } from "@effect/vitest";
import {
  COMMANDER_THREAD_ID,
  CommandId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@sparky/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ServerSettings from "../serverSettings.ts";
import { ensureCommander } from "./CommanderUpgrade.ts";

const scratchProjectId = ProjectId.make("project:scratch");
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "test-model" };
const settings = {
  defaultModelSelection: modelSelection,
  providerInstances: {},
};

const runtime = ProviderReplayHarness.layerWithRegistry(
  { name: "commander-upgrade" },
  ProviderAdapterRegistry.layerFromAdapters([]),
  { databaseLayer: SqlitePersistence.layerMemory, runEffectWorker: false, settings },
);
const layer = Layer.mergeAll(
  runtime,
  SqlitePersistence.layerMemory,
  ServerSettings.layerTest(settings),
  Layer.succeed(ManagedProjectFolders.ManagedProjectFolders, {
    scratchRoot: Effect.succeedNone,
    settledScratchRoot: Effect.succeedNone,
    ensureScratchProject: Effect.succeed({ projectId: scratchProjectId }),
    isScratchProject: (projectId) => Effect.succeed(projectId === scratchProjectId),
    folderForThread: () => Effect.succeedNone,
    namedProjectsRoot: "/projects",
    createNamedProject: () => Effect.die("unused createNamedProject"),
  }),
);

it.effect("archives persona threads once and leaves one Commander", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const create = (id: string) => {
      const threadId = ThreadId.make(id);
      return orchestrator
        .dispatch({
          type: "thread.create",
          commandId: CommandId.make(`create:${id}`),
          threadId,
          projectId: ProjectId.make("project:app"),
          title: id,
          modelSelection,
          runtimeMode: "approval-required",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          createdBy: "user",
          creationSource: "web",
        })
        .pipe(Effect.as(threadId));
    };
    const plain = yield* create("thread:plain");
    const persona = yield* create("thread:persona");
    const sql = yield* SqlClient.SqlClient;
    // Only stored rows still carry a persona: no command sets one any more.
    const legacyPersona = {
      id: "lead",
      name: "Lead",
      role: "Leads the work",
      picture: "commander",
      instructions: "Delegate, never edit.",
      readOnly: false,
    };
    yield* sql`
      UPDATE orchestration_v2_projection_threads
      SET payload_json = json_set(payload_json, '$.commander', json(${JSON.stringify(legacyPersona)}))
      WHERE thread_id = ${persona}
    `;

    yield* ensureCommander();

    assert.isNull((yield* projections.getThread(plain)).archivedAt);
    assert.isNotNull((yield* projections.getThread(persona)).archivedAt);
    const commander = yield* projections.getThread(COMMANDER_THREAD_ID);
    assert.equal(commander.projectId, scratchProjectId);
    assert.equal(commander.runtimeMode, "full-access");
    assert.isTrue(commander.titleRenamed);

    yield* orchestrator.dispatch({
      type: "thread.unarchive",
      commandId: CommandId.make("unarchive"),
      threadId: persona,
    });
    yield* ensureCommander();
    assert.isNull((yield* projections.getThread(persona)).archivedAt);

    for (const type of [
      "thread.archive",
      "thread.delete",
      "thread.settle",
      "thread.auto-settle",
    ] as const) {
      const base = { commandId: CommandId.make(type), threadId: COMMANDER_THREAD_ID };
      const refused = yield* Effect.flip(
        orchestrator.dispatch(
          type === "thread.auto-settle"
            ? { ...base, type, snapshotAt: commander.updatedAt }
            : { ...base, type },
        ),
      );
      assert.include(
        String("cause" in refused ? refused.cause : refused),
        "The Commander can't be",
      );
    }
  }).pipe(Effect.provide(layer)),
);
