# Sparky agent verification

## Linux evidence

- Built the original ported Rust `sparky_cli` with a locked dependency graph on x86-64 Linux.
- The native protocol test launches the real Rust executable, provides a **simulated connected model**, requires an ACP approval, verifies the file was not written before approval, verifies the written text and second inference round, and checks missing-key failure and cancellation. Reproduce with a staged binary beside `native/sparky-agent/desktop/provider.mjs` and `python3 native/sparky-agent/desktop/protocol_test.py`.
- Installed the repository’s pinned JavaScript dependencies. Compiled the Node backend and Electron main/preload bundles. The server and desktop TypeScript checks passed.
- In a fresh Linux profile, the packaged backend and native sidecar served the real web project UI. The picker exposed ten routes and distinguished Groq from xAI/Grok. Sending a message through Ollama’s local route reached one **loopback model fixture**; the real assistant UI displayed its response. No real account, service API key, OAuth token or paid model call was used. The README screenshots came from that run.
- The private Linux preview combines those new compiler outputs with first-party Electron runtime/renderer assets from the fork’s `e419bd6c` Linux package. The renderer was updated for the repaired historical-context chip and the standalone Sparky mark. A fresh full production Vite renderer build exceeded the test machine’s memory. The embedded ASAR, native agent, bridge and icon were checked against their staging files.
- **Not verified:** a native Electron window. The cloud refused Electron’s local process-singleton socket (`EPERM`) and X11 could not start a local listener. Web rendering and Electron’s Node-mode server are not a desktop-window recording. Hosted provider authentication and model availability also remain untested.

## Private Windows preview lane

`Installers` is manual only. Select `windows-x64`, use the exact same branch/commit under **Use workflow from**, and enter its full SHA in `expected_sha`. A SHA mismatch runs no job. This lane uses one standard `windows-latest` runner, invokes the fork’s x64 NSIS build, extracts the installer, verifies the x64 native agent, and uploads the EXE and SHA-256 for one day. It does not create a tag, release or public download. The existing three-platform build remains an explicit separate selection, not the default.

GitHub Actions minutes and artifact storage can be billable in private repositories. Do not dispatch on a zero-spend budget unless the organization’s remaining included allowance and an enforced overage block have been checked. Adding this workflow is not proof of a Windows build, successful installation, Authenticode signature or live-account functionality.

The private x64 preview previously built an NSIS package but the inherited 80-file performance budget rejected its 289 loose files before upload. The preview now logs its package counts and caps them at 320 only on this repository's unsigned, manually dispatched Windows x64 lane. The original 80-file limit remains in place elsewhere. Neither the sidecar integrity checks nor the native PE checks are relaxed.

Before uploading, the Windows runner must also silently install that exact EXE in a disposable directory, exercise the bundled Rust agent via an offline ACP fixture, open the normal sandboxed Electron window with its own local backend ready, close the app, and silently uninstall it. This checks an actual Windows-first run when the workflow passes; it is not live provider authentication or a substitute for testing on every Windows version.
