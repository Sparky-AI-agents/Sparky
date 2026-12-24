# Install Sparky

Sparky runs coding agents on your computer (or server) and lets you control them from the desktop app or the web app. Install Sparky on the machine where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch Sparky first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Command line

Install the `sparky` command to `~/.local/bin`:

```bash
# macOS / Linux
curl -fsSL https://sparky.invalid/install.sh | sh
```

```powershell
# Windows (PowerShell)
irm https://sparky.invalid/install.ps1 | iex
```

Set `SPARKY_CHANNEL=nightly` for nightly builds or `SPARKY_VERSION=<ver>` to pin a version. To try once without installing, run `npx sparky@latest` (requires Node.js; always runs the latest stable release).

| Task                          | Command                                                                     |
| ----------------------------- | --------------------------------------------------------------------------- |
| Start server and open web app | `sparky` (or `sparky ./my-project`)                                         |
| Start server without browser  | `sparky serve`                                                              |
| Run in the background         | `sparky service install` ([Background service](./background-service.md))    |
| Update                        | `sparky update`                                                             |
| Reclaim database space        | `sparky doctor` ([Details](./background-service.md#reclaim-database-space)) |
| Uninstall                     | `sparky uninstall`                                                          |

If `sparky` reports a server is already running, connect with `sparky pair` or pass a separate `--base-dir`. Run `sparky --help` for all commands.

### Intel Macs

There is no standalone `sparky` binary for Intel Macs—use the desktop app, or build a server from source with `vp` ([development runbook](https://github.com/Sparky-AI-agents/sparky/blob/main/docs/operations/00_development.md#first-checkout)):

```bash
git clone https://github.com/Sparky-AI-agents/sparky
cd sparky && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

## Desktop app

Choose your installer on the [download page](https://sparky.invalid/download) or install via a package manager:

| Platform                | Command                                                              |
| ----------------------- | -------------------------------------------------------------------- |
| macOS                   | `brew install --cask sparky`                                         |
| Windows                 | `winget install SparkyTools.Sparky` or `scoop install extras/sparky` |
| Debian / Ubuntu         | `sudo apt install ./Sparky-*.deb`                                    |
| Arch Linux              | `yay -S sparky-bin` (or `yay -S sparky-nightly-bin`)                 |
| Nix (flakes, Nix 2.30+) | `nix profile add github:NixOS/nixpkgs/nixos-unstable#sparky`         |

If you haven't added the Extras bucket, run `scoop bucket add extras` before installing with Scoop.

- **Ubuntu and Debian**: Install the `.deb` package. Sparky asks for your password when it installs an update.
- **Linux AppImage**: Make the file executable and run it directly (`chmod +x ./Sparky-*.AppImage && ./Sparky-*.AppImage`). Extracted copies cannot update themselves. If you already extracted the app, point your shortcut to the original AppImage. On Ubuntu or Debian, you can also install the `.deb` and use its launcher.
- **Arch Linux**: Update AUR packages with your AUR helper (`yay -Syu`).
- **NixOS / Home Manager**: Add `pkgs.sparky` to `environment.systemPackages` or `home.packages` (`sparky-desktop` launches the app; `sparky` is included). Update via Nix rather than the in-app updater.

### The `sparky` command

The desktop app bundles `sparky` and sets it up on first launch (manage anytime under **Settings → About → sparky command**). Use **Add to PATH** if needed, then open a new terminal.

- **Open a folder in the running desktop app**: Run `sparky app` (or `sparky app ../my-project`) from a terminal, or drag folders from your file manager onto the desktop sidebar.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Sharing & access** to run agents and projects inside WSL (install provider CLIs inside that distro). Sparky manages its own server runtime inside WSL automatically.

## Providers

Open **Settings → Providers** (web or desktop), select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**.

| Provider         | Install and authenticate                                                                                                                | Guide                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**        | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**       | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**   | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**  | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**     | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**         | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**           | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**    | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**           | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **ACP Registry** | Add GitHub Copilot and other agents in **Settings → Providers → Add provider → Show more**.                                             | [ACP](./providers-acp.md)                 |

- **Binary path**: If a CLI isn't on the server's `PATH` (common with version managers), set **Binary path** in the provider's settings.
- **Updates**: Click **Update now** on outdated provider cards (supports Homebrew, mise `latest`, npm/pnpm/Yarn/Bun/Volta/Vite+, or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during Sparky's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:

```bash
SPARKY_CODEX_PROBE_TIMEOUT_MS=60000 SPARKY_CLAUDE_PROBE_TIMEOUT_MS=60000 sparky serve
```

| Provider     | Environment variable                   |
| ------------ | -------------------------------------- |
| Codex        | `SPARKY_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `SPARKY_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `SPARKY_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `SPARKY_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `SPARKY_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `SPARKY_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `SPARKY_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `SPARKY_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `SPARKY_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `SPARKY_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [User guide index](./README.md): overview of how Sparky works.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Updating Sparky](./updating.md): keep apps, servers, and providers up to date.
