<p align="center"><img src="./assets/prod/sparky-mark.png" alt="Sparky mark" width="88" height="88"></p>

# Sparky

A desktop workspace for coding agents. This private edition pairs the T3 Code desktop shell with Sparky’s original Rust agent.

## Build on Linux

Use the Node and pnpm versions in [package.json](./package.json), plus Rust and the native prerequisites in the [development runbook](./docs/operations/00_development.md). From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm run dist:desktop:linux
```

The artifact builder compiles the native agent from its locked Rust workspace and stages it with the desktop app. This branch does not publish a release, and it does not add mobile, pairing or remote-computer features.

[Build and test evidence](./docs/user/sparky-agent-verification.md) · [Source control](./docs/user/source-control.md) · [Permission modes](./docs/user/permission-modes.md) · [Documentation](./docs/README.md)

## Credits and licensing

The desktop shell is based on [T3 Code](https://github.com/pingdotgg/t3code). The native agent originated in [Sparky](https://github.com/Sparky-AI-agents/sparky). Retain the [desktop license](./LICENSE), the [agent license](./native/sparky-agent/LICENSE), and the third-party notices.
