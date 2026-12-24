import {
  COMMANDER_THREAD_GROUP,
  COMMANDER_THREAD_ID,
  CommandId,
  DEFAULT_MODEL,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  isRuntimeModeAbove,
  type ModelSelection,
  ProviderInstanceId,
} from "@sparky/contracts";
import * as Effect from "effect/Effect";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ServerSettings from "../serverSettings.ts";

const FALLBACK_MODEL: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: DEFAULT_MODEL,
};

/**
 * Archives the threads that wore a persona, then creates the one Commander. Its thread marks the
 * upgrade done, so it comes last: a crash before it repeats the archives, which their receipts skip.
 */
export const ensureCommander = Effect.fn("CommanderUpgrade.ensureCommander")(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  if ((yield* projections.findThread(COMMANDER_THREAD_ID)) !== null) return;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const { defaultModelSelection } = yield* serverSettings.getSettings;

  yield* Effect.forEach(
    yield* projections.listPersonaThreadIds(),
    (threadId) =>
      orchestrator
        .dispatch({
          type: "thread.archive",
          commandId: CommandId.make(`commander-upgrade:archive:${threadId}`),
          threadId,
        })
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not archive an old Commander thread", { threadId, cause }),
          ),
        ),
    { discard: true },
  );

  const { projectId } = yield* folders.ensureScratchProject;
  const ceiling = serverSettings.managedPolicy?.limits?.maxRuntimeMode;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("commander-upgrade:create"),
    threadId: COMMANDER_THREAD_ID,
    projectId,
    group: COMMANDER_THREAD_GROUP,
    title: "Commander",
    titleRenamed: true,
    modelSelection: defaultModelSelection ?? FALLBACK_MODEL,
    runtimeMode:
      ceiling !== undefined && isRuntimeModeAbove("full-access", ceiling) ? ceiling : "full-access",
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    branch: null,
    worktreePath: null,
    createdBy: "system",
    creationSource: "server",
  });
});
