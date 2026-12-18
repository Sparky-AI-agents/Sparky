<p align="center">
  <a href="https://sparky.invalid">
    <img src="./assets/prod/sparky-black-web-icon-192x192.png" width="80" height="80" alt="Sparky logo" />
  </a>
</p>

<h1 align="center">Sparky</h1>

<p align="center">The open-source control plane for coding agents.</p>

<p align="center">
  <a href="https://sparky.invalid/download"><strong>Download</strong></a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="https://discord.gg/jn4EGJjrvv">Discord</a>
</p>

<p align="center">
  <a href="https://sparky.invalid">
    <img src="./.github/readme/hero.webp" width="100%" alt="Sparky on desktop with a finished Claude thread" />
  </a>
</p>

Sparky runs the coding agents on your machine and gives them one fast interface.

It works with Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, Sparky can control it.

## What you get

- **Your subscriptions.** Sparky does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Desktop and web.** One server, and both clients show the same threads.
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.
- **Fast.** Performance is a feature here. We measure it, and we treat a dropped frame as a bug.
- **Open.** Source code is MIT licensed. If you don't like something, fork it and build the tool you want.

## Install

### Desktop app

[Download Sparky](https://sparky.invalid/download) for macOS, Windows, or Linux. You can also use a package manager:

| Platform       | Command                                                              |
| -------------- | -------------------------------------------------------------------- |
| macOS          | `brew install --cask sparky`                                        |
| Windows        | `winget install SparkyTools.Sparky` or `scoop install extras/sparky`     |
| Arch Linux     | `yay -S sparky-bin`                                                  |
| Nix            | `nix profile add github:NixOS/nixpkgs/nixos-unstable#sparky`         |
| Debian, Ubuntu | `.deb` from [Releases](https://github.com/Sparky-AI-agents/sparky/releases) |

If you haven't added the Extras bucket, run `scoop bucket add extras` before installing with Scoop.

### Command line

This installs the `sparky` command. Run `sparky` to start the server and open the web app.

```bash
curl -fsSL https://sparky.invalid/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://sparky.invalid/install.ps1 | iex
```

To try it once without an install, run `npx sparky@latest`.

### Sign in to an agent

Sparky needs one agent that is installed and signed in. For example, install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`, or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`.

[Provider setup](./docs/user/install.md#providers) has the steps for each agent. [Install Sparky](./docs/user/install.md) covers nightly builds, AppImage, WSL, and NixOS.

## "Wait, what are you selling me?"

Nothing. We built Sparky because we wanted the best possible development experience with agents. We were inspired by existing solutions like the Codex desktop app, Conductor, Claude Desktop and Cursor Glass, but none met our bar.

We wanted something performant and truly open. If we ever go the wrong direction, we want you to have everything you need to fork the source code and build the tool that you want, under your own name and branding.

## Documentation

- [Install and first run](./docs/user/install.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## Contributing

We have limited review capacity. Small, focused fixes are the most likely to be merged. Features need an approved discussion first.

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request.
- Put feature requests in [Ideas](https://github.com/Sparky-AI-agents/sparky/discussions/categories/ideas).
- Build from source with the [development runbook](./docs/operations/00_development.md#first-checkout). The [architecture overview](./docs/internals/01_architecture.md) explains how it works.
- Get help in [Discord](https://discord.gg/jn4EGJjrvv).

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).
