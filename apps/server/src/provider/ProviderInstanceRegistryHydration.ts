import {
  defaultInstanceIdForDriver,
  resolveProjectProviderInstanceEnabled,
  TextGenerationError,
  ProviderDriverKind,
  ProviderInstanceId,
  providerInstanceConfigEnabledFlag,
  resolveProviderInstanceEnabled,
  type ProviderInstanceConfig,
  type ProviderInstanceConfigMap,
  ServerSettings,
} from "@sparky/contracts";
import { SparkyConnection } from "@sparky/provider-core/server/textGeneration";
import * as NodeUtil from "node:util";

import * as HostProcess from "@sparky/shared/HostProcess";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ManagedProviders from "../policy/managedProviders.ts";
import * as Settings from "../serverSettings.ts";
import * as SecretResolver from "../secrets/SecretResolver.ts";
import { BUILT_IN_DRIVERS, type BuiltInDriversEnv } from "./builtInDrivers.ts";
import * as ProviderInstanceRegistry from "./ProviderInstanceRegistry.ts";
import * as ProviderInstanceRegistryMutator from "./ProviderInstanceRegistryMutator.ts";
import * as ProviderOrchestrationAdapterInfrastructure from "./ProviderOrchestrationAdapterInfrastructure.ts";
import * as AcpRegistrySupport from "@sparky/provider-acp-registry/server/AcpRegistrySupport";
import * as ProviderHostLive from "./ProviderHostLive.ts";
import type * as ProviderHost from "@sparky/provider-core/server/ProviderHost";
import type * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as ServerConfig from "../config.ts";
import type * as PortScanner from "../preview/PortScanner.ts";

type ProviderInstanceRegistryHydrationEnv =
  | Exclude<
      BuiltInDriversEnv,
      | ProviderOrchestrationAdapterInfrastructure.ProviderOrchestrationAdapterInfrastructure
      | AcpRegistrySupport.AcpRegistryCatalog
      | ProviderHost.ProviderHost
    >
  | Settings.ServerSettingsService
  | BackgroundPolicy.BackgroundPolicy
  | ServerConfig.ServerConfig
  | Path.Path
  | FileSystem.FileSystem
  // Secret provider reads.
  | SecureRandom.SecureRandom
  // The Claude runner counts its CLIs as running agents for port discovery.
  | PortScanner.PortDiscovery
  // Adapter ids read which subagent threads predate short ids.
  | SqlClient.SqlClient;

export const deriveProviderInstanceConfigMap = (
  settings: ServerSettings,
): ProviderInstanceConfigMap => {
  const merged: Record<string, ProviderInstanceConfig> = { ...settings.providerInstances };

  for (const driver of BUILT_IN_DRIVERS) {
    if (driver.metadata.hasDefaultInstance === false) continue;
    const instanceId = defaultInstanceIdForDriver(driver.driverKind);
    if (instanceId in merged) continue;
    merged[instanceId] = { driver: driver.driverKind };
  }

  // Probe project-enabled instances even if disabled machine-wide; project threads can still route to them.
  for (const overrides of Object.values(settings.projectSettingsOverrides)) {
    for (const [rawInstanceId, projectOverride] of Object.entries(
      overrides?.providerInstances ?? {},
    )) {
      if (projectOverride.enabled !== true) continue;
      const instanceId = rawInstanceId as ProviderInstanceId;
      const existing = merged[instanceId];
      if (existing === undefined || resolveProviderInstanceEnabled(existing)) continue;
      merged[instanceId] = {
        ...existing,
        enabled: true,
        ...(providerInstanceConfigEnabledFlag(existing.config) === false
          ? { config: { ...(existing.config as Record<string, unknown>), enabled: true } }
          : {}),
      };
    }
  }

  return merged as ProviderInstanceConfigMap;
};

// The descriptor contains executable paths only. Secrets remain with the selected provider.
const seedSparkyAgent = Effect.fn("ProviderInstanceRegistryHydration.seedSparkyAgent")(function* () {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const env = yield* HostProcess.Environment;
  const launcher = env.SPARKY_BUNDLED_AGENT_BRIDGE;
  if (!launcher || !path.isAbsolute(launcher) || !(yield* fs.exists(launcher))) return;
  const settings = yield* Settings.ServerSettingsService;
  const id = ProviderInstanceId.make("sparkyAgent");
  const current = (yield* settings.getSettings).providerInstances[id];
  const node = yield* HostProcess.ExecutablePath;
  if (current) return; // An existing configuration belongs to its owner.
  yield* settings.updateProviderInstance({operation:"upsert", instanceId:id, instance:{
    displayName:"Sparky", driver:ProviderDriverKind.make("acpRegistry"),
    config:{source:"local", commandPath:node, commandArgs:[launcher]},
  }});
});

const DEV_REPLAY_INSTANCE_ID = ProviderInstanceId.make("devReplay");

/**
 * Dev servers run from source keep a free ACP agent that replays recorded turns, so UI checks
 * need no paid model. Bundled servers, such as desktop dev, have no agent script and skip it.
 */
const seedDevReplayInstance = Effect.fn("ProviderInstanceRegistryHydration.seedDevReplayInstance")(
  function* () {
    const config = yield* ServerConfig.ServerConfig;
    if (config.devUrl === undefined) return;
    const path = yield* Path.Path;
    const agentPath = yield* path.fromFileUrl(
      new URL("../../scripts/dev-replay-agent.ts", import.meta.url),
    );
    if (!(yield* (yield* FileSystem.FileSystem).exists(agentPath))) return;
    const commandPath = yield* HostProcess.ExecutablePath;
    const serverSettings = yield* Settings.ServerSettingsService;
    const existing = (yield* serverSettings.getSettings).providerInstances[DEV_REPLAY_INSTANCE_ID];
    const existingConfig = existing?.config as Record<string, unknown> | undefined;
    // Rewritten only when stale: the node and checkout paths can move.
    if (
      existingConfig?.commandPath === commandPath &&
      (existingConfig.commandArgs as ReadonlyArray<unknown> | undefined)?.[0] === agentPath
    ) {
      return;
    }
    // Keeps user edits, such as turning the provider off.
    const instance: ProviderInstanceConfig = {
      displayName: "Replay (dev)",
      ...existing,
      driver: ProviderDriverKind.make("acpRegistry"),
      config: { ...existingConfig, source: "local", commandPath, commandArgs: [agentPath] },
    };
    yield* serverSettings.updateProviderInstance({
      operation: "upsert",
      instanceId: DEV_REPLAY_INSTANCE_ID,
      instance,
    });
  },
);

// A label is display-only, so only kind and config can change what a vault returns.
const vaultConfigs = (settings: ServerSettings) =>
  Object.entries(settings.secretProviders).map(([id, { kind, config }]) => [id, kind, config]);

// A host built earlier (for the ACP registry) lacks PortDiscovery; build this one fresh.
const providerHostLayer = Layer.fresh(ProviderHostLive.layer);

export const layerSettingsWatcher = (
  settingsChanges: Stream.Stream<ServerSettings>,
  // The settings the registry was built from: a change queued during startup differs from these.
  initialSettings: ServerSettings | undefined,
) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const mutator = yield* ProviderInstanceRegistryMutator.ProviderInstanceRegistryMutator;
      const serverSettings = yield* Settings.ServerSettingsService;
      let secretProviders = initialSettings && vaultConfigs(initialSettings);
      yield* settingsChanges.pipe(
        Stream.runForEach(() =>
          // The subscription predates the seed read, so a queued change can be
          // older than the seed. A failed current read must leave the registry intact.
          serverSettings.getSettings.pipe(
            Effect.flatMap((current) =>
              Effect.gen(function* () {
                yield* mutator.reconcile(deriveProviderInstanceConfigMap(current));
                // Reconcile leaves instances parked on an unreadable secret alone,
                // and a corrected secret provider is what can make them readable.
                const next = vaultConfigs(current);
                if (!NodeUtil.isDeepStrictEqual(secretProviders, next)) {
                  secretProviders = next;
                  yield* mutator.reloadSecrets();
                }
              }),
            ),
            Effect.catchCause((cause) =>
              Effect.logError("ProviderInstanceRegistry reconcile failed", cause),
            ),
          ),
        ),
        Effect.forkScoped,
      );
    }),
  );

export const layer: Layer.Layer<
  | ProviderInstanceRegistry.ProviderInstanceRegistry
  | ProviderInstanceRegistryMutator.ProviderInstanceRegistryMutator,
  never,
  ProviderInstanceRegistryHydrationEnv
> = Layer.unwrap(
  Effect.gen(function* () {
    const serverSettings = yield* Settings.ServerSettingsService;
    yield* seedSparkyAgent().pipe(Effect.catchCause(() => Effect.logWarning("Bundled Sparky agent unavailable")));
    yield* seedDevReplayInstance().pipe(
      Effect.catchCause((cause) => Effect.logWarning("Dev replay agent unavailable", cause)),
    );
    // Subscribe before the seed read so saves during registry construction are queued.
    const settingsChanges = yield* serverSettings.subscribeChanges;
    const initialSettings: ServerSettings | undefined = yield* serverSettings.getSettings.pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const initialConfigMap =
      initialSettings === undefined
        ? ({} as ProviderInstanceConfigMap)
        : deriveProviderInstanceConfigMap(initialSettings);

    // Drivers launch from the host environment, minus launch overrides a policy ignores.
    const hostEnvironment = ManagedProviders.providerHostEnvironment(
      serverSettings.managedPolicy,
      yield* HostProcess.Environment,
    );
    // Instances of drivers the policy leaves out stay listed, as unavailable, so their threads
    // explain why instead of losing their provider.
    let liveRegistry: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"] | undefined;
    const fs=yield* FileSystem.FileSystem;
    const bundledBridge=(yield* HostProcess.Environment).SPARKY_BUNDLED_AGENT_BRIDGE;
    const bundledNode=yield* HostProcess.ExecutablePath;
    const connection: typeof SparkyConnection.Service = {isBundledLauncher:(command,args)=>!!bundledBridge && command===bundledNode && args.length===1 && args[0]===bundledBridge, complete:Effect.fn("SparkyConnection.complete")(function*({model,projectId,prompt}) {
      const [scope,account,...rest]=model.split("/");
      const slug=rest.join("/");
      const unavailable=()=>new TextGenerationError({operation:"generateSparkyModelTurn",detail:"Selected connection is unavailable."});
      if(scope!=="connected" || !account || account==="sparkyAgent" || !slug || !liveRegistry) return yield* unavailable();
      const id=ProviderInstanceId.make(account);
      const settings=yield* serverSettings.getSettings.pipe(Effect.mapError(unavailable));
      if(!resolveProjectProviderInstanceEnabled(settings,projectId,id))return yield* unavailable();
      const instance=yield* liveRegistry.getInstance(id);
      if(!instance?.enabled || instance.driverKind==="acpRegistry" || !instance.textGeneration.generateSparkyModelTurn)return yield* unavailable();
      const snapshot=yield* instance.snapshot.getSnapshot;
      if(!snapshot.installed || snapshot.auth.status==="unauthenticated" || snapshot.status==="error")return yield* unavailable();
      const choices=snapshot.models.filter(m=>m.supportsTextGeneration!==false && !m.isLegacy);
      const chosen=slug==="default" ? choices.find(m=>m.isDefault)??choices[0] : choices.find(m=>m.slug===slug);
      if(!chosen)return yield* unavailable();
      return yield* Effect.scoped(Effect.gen(function*(){
        const cwd=yield* fs.makeTempDirectoryScoped().pipe(Effect.mapError(unavailable));
        return yield* instance.textGeneration.generateSparkyModelTurn!({cwd,prompt,modelSelection:{instanceId:id,model:chosen.slug}});
      }));
    })};
    const bindRegistry=Layer.effectDiscard(Effect.gen(function*(){liveRegistry=yield* ProviderInstanceRegistry.ProviderInstanceRegistry;}));
    const layerMutable = ProviderInstanceRegistry.layer({
      drivers: BUILT_IN_DRIVERS,
      configMap: initialConfigMap,
      blockedReason: (driver) =>
        ManagedProviders.disallowedDriverReason(serverSettings.managedPolicy, driver),
    }).pipe(
      Layer.provide(Layer.succeed(SparkyConnection,connection)),
      Layer.provide(ProviderOrchestrationAdapterInfrastructure.layer),
      Layer.provide(AcpRegistrySupport.layerFromHost),
      Layer.provide(providerHostLayer),
      Layer.provide(Layer.succeed(HostProcess.Environment, hostEnvironment)),
      Layer.provide(SecretResolver.layer),
    );

    return Layer.merge(bindRegistry,layerSettingsWatcher(settingsChanges, initialSettings)).pipe(
      Layer.provideMerge(layerMutable),
    );
  }),
) as Layer.Layer<
  | ProviderInstanceRegistry.ProviderInstanceRegistry
  | ProviderInstanceRegistryMutator.ProviderInstanceRegistryMutator,
  never,
  ProviderInstanceRegistryHydrationEnv
>;
