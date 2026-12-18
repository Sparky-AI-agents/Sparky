// oxlint-disable effecttsgo/node-builtin-import -- builds real worktree layouts on disk.
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NetService from "@sparky/shared/Net";
import * as HostProcess from "@sparky/shared/HostProcess";
import { afterAll, assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";

import { createDevRunnerEnv, resolveModePortOffsets, runDevRunnerWithInput } from "./dev-runner.ts";

const emptyConfigLayer = ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }));
const netServiceLayer = Layer.succeed(NetService.NetService, {
  canListenOnHost: () => Effect.succeed(true),
  probeListenOnHost: () => Effect.succeed(true),
  isPortAvailableOnLoopback: () => Effect.succeed(true),
  hasListenerOnHost: () => Effect.succeed(false),
  reserveLoopbackPort: () => Effect.succeed(49_152),
  findAvailablePort: (port) => Effect.succeed(port),
});

function mockProcess(exit: number | PlatformError.PlatformError) {
  const exitCode =
    typeof exit === "number"
      ? Effect.succeed(ChildProcessSpawner.ExitCode(exit))
      : Effect.fail(exit);
  return ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode,
    exitStatus: Effect.map(exitCode, (code) => ({ _tag: "Exited", code })),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    unref: Effect.succeed(Effect.void),
    stdin: Sink.drain,
    stdout: Stream.empty,
    stderr: Stream.empty,
    all: Stream.empty,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
  });
}

// The runner locks its home on disk, so tests never point it at a shared path.
const devServerHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "sparky-dev-runner-"));
afterAll(() => NodeFS.rmSync(devServerHome, { recursive: true, force: true }));

const devServerInput = {
  mode: "dev:server",
  sparkyHome: devServerHome,
  browser: undefined,
  autoBootstrapProjectFromCwd: undefined,
  logWebSocketEvents: undefined,
  host: undefined,
  port: 13_773,
  devUrl: undefined,
  dryRun: false,
  runArgs: ["--inspect", "secret-token-value"],
} as const;

it.layer(NodeServices.layer)("dev-runner", (it) => {
  describe("createDevRunnerEnv", () => {
    it.effect.each(["dev", "dev:web", "dev:desktop"] as const)(
      "pins Vite to the host of the URL it announces in %s mode",
      (mode) =>
        Effect.gen(function* () {
          // An inherited value, like one from .env, must not move Vite's bind.
          const env = yield* createDevRunnerEnv({
            mode,
            baseEnv: { SPARKY_DEV_WEB_HOST: "::1" },
            serverOffset: 0,
            webOffset: 0,
            sparkyHome: undefined,
            browser: undefined,
            autoBootstrapProjectFromCwd: undefined,
            logWebSocketEvents: undefined,
            host: undefined,
            port: undefined,
            devUrl: undefined,
          });
          assert.equal(env.SPARKY_DEV_WEB_HOST, "127.0.0.1");
          assert.equal(env.VITE_DEV_SERVER_URL, "http://127.0.0.1:5733");
        }),
    );

    it.effect("turns product analytics off unless the developer opts in", () =>
      Effect.gen(function* () {
        const input = {
          mode: "dev",
          serverOffset: 0,
          webOffset: 0,
          sparkyHome: undefined,
          browser: undefined,
          autoBootstrapProjectFromCwd: undefined,
          logWebSocketEvents: undefined,
          host: undefined,
          port: undefined,
          devUrl: undefined,
        } as const;
        const byDefault = yield* createDevRunnerEnv({ ...input, baseEnv: {} });
        const optedIn = yield* createDevRunnerEnv({
          ...input,
          baseEnv: { SPARKY_TELEMETRY_ENABLED: "true" },
        });

        assert.equal(byDefault.SPARKY_TELEMETRY_ENABLED, "false");
        assert.equal(optedIn.SPARKY_TELEMETRY_ENABLED, "true");
      }),
    );

    it.effect.each(["dev"] as const)("leaves the client backend URLs unset in %s mode", (mode) =>
      Effect.gen(function* () {
        const env = yield* createDevRunnerEnv({
          mode,
          baseEnv: {
            VITE_HTTP_URL: "http://localhost:1234",
            VITE_WS_URL: "ws://localhost:1234",
          },
          serverOffset: 0,
          webOffset: 0,
          sparkyHome: undefined,
          browser: undefined,
          autoBootstrapProjectFromCwd: undefined,
          logWebSocketEvents: undefined,
          host: undefined,
          port: undefined,
          devUrl: undefined,
        });

        assert.equal(env.VITE_HTTP_URL, undefined);
        assert.equal(env.VITE_WS_URL, undefined);
        assert.equal(env.SPARKY_PORT, "13773");
        // Vite binds 127.0.0.1; a `localhost` pairing link could open another account's ::1.
        assert.equal(env.VITE_DEV_SERVER_URL, "http://127.0.0.1:5733");
        // Vite binds this even when a HOST from .env would point it elsewhere.
        assert.equal(env.SPARKY_DEV_WEB_HOST, "127.0.0.1");
        assert.equal(env.SPARKY_SINGLE_ORIGIN_DEV, "1");
      }),
    );

    it.effect("drops an inherited SPARKY_HOST and SPARKY_LAN from a parent Sparky server", () =>
      Effect.gen(function* () {
        const env = yield* createDevRunnerEnv({
          mode: "dev",
          baseEnv: { SPARKY_PORT: "3773", SPARKY_HOST: "0.0.0.0", SPARKY_LAN: "true" },
          serverOffset: 0,
          webOffset: 0,
          sparkyHome: undefined,
          browser: undefined,
          autoBootstrapProjectFromCwd: undefined,
          logWebSocketEvents: undefined,
          host: undefined,
          port: undefined,
          devUrl: undefined,
        });

        assert.equal(env.SPARKY_PORT, "13773");
        assert.equal(env.SPARKY_HOST, undefined);
        assert.equal(env.SPARKY_LAN, undefined);
      }),
    );
  });

  describe("resolveModePortOffsets", () => {
    it.effect("uses a shared fallback offset for dev mode", () =>
      Effect.gen(function* () {
        const taken = new Set([13773, 5733]);
        const offsets = yield* resolveModePortOffsets({
          mode: "dev",
          startOffset: 0,
          hasExplicitServerPort: false,
          hasExplicitDevUrl: false,
          checkPortAvailability: (port) => Effect.succeed(!taken.has(port)),
        });

        assert.deepStrictEqual(offsets, { serverOffset: 1, webOffset: 1 });
      }),
    );
  });

  describe("runDevRunnerWithInput", () => {
    it.effect("expands a home-relative Sparky home the way the server does", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const homeFor = (sparkyHome: string) =>
          createDevRunnerEnv({
            mode: "dev",
            baseEnv: {},
            serverOffset: 0,
            webOffset: 0,
            sparkyHome,
            browser: undefined,
            autoBootstrapProjectFromCwd: undefined,
            logWebSocketEvents: undefined,
            host: undefined,
            port: undefined,
            devUrl: undefined,
          }).pipe(
            Effect.provideService(HostProcess.HomeDirectory, "/home/dev"),
            Effect.map((env) => env.SPARKY_HOME),
          );

        assert.equal(yield* homeFor("~/sparky-dev"), path.join("/home/dev", "sparky-dev"));
        assert.equal(yield* homeFor("~"), "/home/dev");
        assert.equal(yield* homeFor("~\\sparky-dev"), path.join("/home/dev", "sparky-dev"));
        assert.equal(yield* homeFor("  ~/sparky-dev  "), path.join("/home/dev", "sparky-dev"));
        assert.equal(yield* homeFor("~someone/sparky-dev"), path.resolve("~someone/sparky-dev"));
        assert.equal(yield* homeFor("relative/sparky-dev"), path.resolve("relative/sparky-dev"));
        assert.equal(yield* homeFor("/tmp/sparky-dev"), path.resolve("/tmp/sparky-dev"));
        // An explicit ~/.sparky would put state in the live userdata; leaving it implicit selects ~/.sparky/dev.
        assert.equal(yield* homeFor("~/.sparky"), undefined);
        assert.equal(yield* homeFor("/home/dev/.sparky/"), undefined);
      }),
    );

    describe("sparky home precedence", () => {
      const makeWorktree = Effect.acquireRelease(
        Effect.sync(() => {
          const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "sparky-devrunner-"));
          NodeFS.writeFileSync(
            NodePath.join(root, ".git"),
            "gitdir: /elsewhere/.git/worktrees/x\n",
          );
          return root;
        }),
        (root) => Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
      );

      const spawnedHome = (input: {
        readonly sparkyHome: string | undefined;
        readonly cwd: string;
        readonly ambientHome: string | undefined;
      }) =>
        Effect.gen(function* () {
          let captured: Record<string, string | undefined> | undefined;
          const spawnerLayer = Layer.succeed(
            ChildProcessSpawner.ChildProcessSpawner,
            ChildProcessSpawner.make((command) => {
              captured = (
                command as {
                  readonly options?: { readonly env?: Record<string, string | undefined> };
                }
              ).options?.env;
              return Effect.succeed(mockProcess(0));
            }),
          );

          yield* runDevRunnerWithInput({ ...devServerInput, sparkyHome: input.sparkyHome }).pipe(
            Effect.provide(Layer.mergeAll(emptyConfigLayer, netServiceLayer, spawnerLayer)),
            Effect.provideService(HostProcess.Platform, "linux"),
            Effect.provideService(HostProcess.WorkingDirectory, input.cwd),
            // No ~/.sparky here, so these runs never seed from this machine's install.
            Effect.provideService(HostProcess.HomeDirectory, NodePath.join(input.cwd, "home")),
            Effect.provideService(
              HostProcess.Environment,
              input.ambientHome === undefined ? {} : { SPARKY_HOME: input.ambientHome },
            ),
          );

          return captured?.SPARKY_HOME;
        });

      it.effect("prefers the worktree .sparky over an ambient SPARKY_HOME", () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const root = yield* makeWorktree;
          const home = yield* spawnedHome({
            sparkyHome: undefined,
            cwd: root,
            ambientHome: path.join(root, "ambient-home"),
          });
          assert.equal(home, path.join(path.resolve(root), ".sparky"));
        }).pipe(Effect.scoped),
      );

      it.effect("seeds a worktree database from ~/.sparky only when it has none", () =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const root = yield* makeWorktree;
          const home = path.join(root, "home");
          NodeFS.mkdirSync(path.join(home, ".sparky", "userdata"), { recursive: true });
          NodeFS.writeFileSync(path.join(home, ".sparky", "userdata", "statev2.sqlite"), "");

          const spawnedArgs = (seed: boolean | undefined) =>
            Effect.gen(function* () {
              const spawned: Array<ReadonlyArray<string>> = [];
              const spawnerLayer = Layer.succeed(
                ChildProcessSpawner.ChildProcessSpawner,
                ChildProcessSpawner.make((command) => {
                  spawned.push(
                    (command as unknown as { readonly args: ReadonlyArray<string> }).args,
                  );
                  return Effect.succeed(mockProcess(0));
                }),
              );
              yield* runDevRunnerWithInput({ ...devServerInput, sparkyHome: undefined, seed }).pipe(
                Effect.provide(Layer.mergeAll(emptyConfigLayer, netServiceLayer, spawnerLayer)),
                Effect.provideService(HostProcess.Platform, "linux"),
                Effect.provideService(HostProcess.WorkingDirectory, root),
                Effect.provideService(HostProcess.HomeDirectory, home),
                Effect.provideService(HostProcess.Environment, {}),
                // Each run is its own runner process, which releases the state directory lock.
                Effect.scoped,
              );
              return spawned.filter((args) =>
                args.some((arg) => arg.endsWith("migrate-dev-db.ts")),
              );
            });

          assert.deepStrictEqual(yield* spawnedArgs(false), []);
          const [seedArgs] = yield* spawnedArgs(undefined);
          assert.includeMembers([...(seedArgs ?? [])], ["--base-dir", path.join(root, ".sparky")]);

          // Either database means the worktree already has data.
          for (const name of ["state.sqlite", "statev2.sqlite"]) {
            const file = path.join(root, ".sparky", "userdata", name);
            NodeFS.mkdirSync(path.dirname(file), { recursive: true });
            NodeFS.writeFileSync(file, "");
            assert.deepStrictEqual(yield* spawnedArgs(undefined), []);
            NodeFS.rmSync(file);
          }
        }).pipe(Effect.scoped),
      );
    });
  });
});
