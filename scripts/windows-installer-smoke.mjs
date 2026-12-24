// oxlint-disable sparky/namespace-node-imports, sparky/no-global-process-runtime -- This CI smoke test is plain Node with no Effect runtime.
// Runs only on an ephemeral Windows CI runner, against the exact NSIS EXE to upload.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
assert.equal(process.platform, "win32", "This smoke test requires native Windows");
const [target] = process.argv.slice(2);
assert.ok(target && path.extname(target).toLowerCase() === ".exe", "Pass the x64 NSIS installer");
const installer = path.resolve(target);
const root = await mkdtemp(
  path.join(process.env.RUNNER_TEMP ?? process.env.TEMP, "sparky-install-"),
);
const install = path.join(root, "Installed Sparky");
const profile = path.join(root, "profile");
const env = {
  ...process.env,
  SPARKY_HOME: path.join(root, "state"),
  APPDATA: path.join(profile, "Roaming"),
  LOCALAPPDATA: path.join(profile, "Local"),
  DO_NOT_TRACK: "1",
  SPARKY_TELEMETRY_ENABLED: "false",
  SPARKY_OTEL_SDK_DISABLED: "true",
  SPARKY_DISABLE_AUTO_UPDATE: "true",
  SPARKY_SMOKE_INSTALL: install,
  SPARKY_SMOKE_INSTALLER: installer,
};
delete env.ELECTRON_RUN_AS_NODE;

const powershell = (body, options = {}) =>
  run(
    "pwsh",
    ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; " + body],
    { env, timeout: 180_000, windowsHide: true, ...options },
  );

async function localPort() {
  const server = createServer();
  return await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

// Evaluated only in the packaged Renderer via CI-local CDP, and returns no secret.
function hasReadyRenderer() {
  const root = document.getElementById("root");
  if (
    !root ||
    document.visibilityState !== "visible" ||
    !root.querySelector("button,a,[role=button]") ||
    document.getElementById("boot-shell-card") ||
    (root.querySelector("pre") && /Copy error|Reload app/.test(root.innerText))
  )
    return false;
  return Boolean(
    window.desktopBridge?.getLocalEnvironmentBootstraps?.()?.some((backend) => {
      if (backend.id !== "primary" || !backend.httpBaseUrl) return false;
      const url = new URL(backend.httpBaseUrl);
      // The main process returns a bootstrap token only after its own backend has reported ready.
      return (
        url.protocol === "http:" &&
        (url.hostname === "127.0.0.1" ||
          url.hostname === "localhost" ||
          url.hostname === "[::1]") &&
        Boolean(url.port) &&
        typeof backend.bootstrapToken === "string" &&
        backend.bootstrapToken.length > 0
      );
    }),
  );
}

async function readRenderer(debuggerUrl, port) {
  const debug = new URL(debuggerUrl);
  assert.equal(debug.protocol, "ws:");
  assert.equal(debug.hostname, "127.0.0.1");
  assert.equal(Number(debug.port), port);
  const socket = new WebSocket(debug);
  return await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => done(new Error("Renderer probe timed out")), 3_000);
    let finished = false;
    function done(error, result) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      socket.close();
      if (error) reject(error);
      else resolve(result);
    }
    socket.addEventListener("error", () => done(new Error("Renderer connection failed")), {
      once: true,
    });
    socket.addEventListener(
      "open",
      () =>
        socket.send(
          JSON.stringify({
            id: 1,
            method: "Runtime.evaluate",
            params: {
              returnByValue: true,
              expression: "(" + hasReadyRenderer.toString() + ")()",
            },
          }),
        ),
      { once: true },
    );
    socket.addEventListener("message", ({ data }) => {
      const frame = JSON.parse(data);
      if (frame.id === 1) done(null, frame.result?.result?.value === true);
    });
  });
}

async function awaitRenderer(app, port) {
  const base = "http://127.0.0.1:" + port;
  for (let end = Date.now() + 120_000; Date.now() < end;) {
    if (app.exitCode !== null || app.signalCode !== null)
      throw new Error("Sparky quit before its renderer loaded");
    try {
      const response = await fetch(base + "/json/list", { signal: AbortSignal.timeout(1_000) });
      const target = (await response.json()).find(
        (snapshot) => snapshot.type === "page" && snapshot.url.startsWith("sparky://app/"),
      );
      if (target && (await readRenderer(target.webSocketDebuggerUrl, port))) return;
    } catch {
      // Electron can appear before the local server has authenticated the renderer.
    }
    await delay(750);
  }
  throw new Error("Sparky did not show an interactive renderer with its local backend configured");
}
const exists = async (file) =>
  Boolean(
    await stat(file).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    }),
  );

let app;
let installedExe;
let uninstaller;
try {
  for (const dir of [env.APPDATA, env.LOCALAPPDATA, env.SPARKY_HOME])
    await mkdir(dir, { recursive: true });
  await powershell(String.raw`
    $p = Start-Process -FilePath $env:SPARKY_SMOKE_INSTALLER -ArgumentList "/S /D=$env:SPARKY_SMOKE_INSTALL" -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "Silent NSIS install exited $($p.ExitCode)" }
  `);
  const entries = await readdir(install);
  const apps = entries.filter((entry) => /^Sparky(?: \([^()]+\))?\.exe$/i.test(entry));
  const uninstallers = entries.filter((entry) => /^Uninstall .+\.exe$/i.test(entry));
  assert.equal(apps.length, 1, "Expected one installed Sparky executable");
  installedExe = path.join(install, apps[0]);
  assert.equal(uninstallers.length, 1, "Expected one installed uninstaller");
  uninstaller = path.join(install, uninstallers[0]);
  const bridge = path.join(install, "resources", "sparky-agent", "provider.mjs");
  assert.ok(
    await exists(path.join(install, "resources", "server.asar")),
    "Missing Windows backend ASAR",
  );
  assert.ok(
    await exists(path.join(path.dirname(bridge), "sparky-agent.exe")),
    "Missing native agent EXE",
  );
  const protocol = await run("python", ["native/sparky-agent/desktop/protocol_test.py", bridge], {
    env,
    timeout: 80_000,
  });
  process.stdout.write(protocol.stdout);

  const port = await localPort();
  app = spawn(
    installedExe,
    ["--remote-debugging-address=127.0.0.1", "--remote-debugging-port=" + port],
    {
      cwd: install,
      env,
      stdio: "ignore",
    },
  );
  await new Promise((resolve, reject) => {
    app.once("spawn", resolve);
    app.once("error", reject);
  });
  await awaitRenderer(app, port);
  await powershell(
    String.raw`
    $p = Get-Process -Id $env:SPARKY_SMOKE_PID
    if ($p.MainWindowHandle -eq [IntPtr]::Zero) { throw "No native Sparky main window" }
    if (!$p.CloseMainWindow() -or !$p.WaitForExit(20000)) { throw "Sparky main window did not close" }
  `,
    { env: { ...env, SPARKY_SMOKE_PID: String(app.pid) } },
  );
  console.log(
    "PASS: native Windows window, mounted renderer with local backend, and normal app close.",
  );
} finally {
  try {
    if (app?.pid && app.exitCode === null && app.signalCode === null) {
      await run("taskkill", ["/PID", String(app.pid), "/T", "/F"], {
        env,
        timeout: 15_000,
        windowsHide: true,
      }).catch(() => {});
    }
    if (uninstaller) {
      // Run a copy so the real uninstaller can remove its own installed directory and file.
      const copied = path.join(root, "uninstall-smoke.exe");
      await copyFile(uninstaller, copied);
      await powershell(
        String.raw`
        $p = Start-Process -FilePath $env:SPARKY_SMOKE_UNINSTALLER -ArgumentList "/S _?=$env:SPARKY_SMOKE_INSTALL" -Wait -PassThru
        if ($p.ExitCode -ne 0) { throw "Silent NSIS uninstall exited $($p.ExitCode)" }
      `,
        { env: { ...env, SPARKY_SMOKE_UNINSTALLER: copied } },
      );
      for (const file of [installedExe, uninstaller, path.join(install, "resources")]) {
        assert.equal(await exists(file), false, "Uninstall left installed binaries at " + file);
      }
      console.log("PASS: silent Windows uninstall removed the application and native files.");
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
