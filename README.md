<p align="center"><img src="./assets/prod/sparky-gold.png" alt="Sparky gold desktop mark" width="88" height="88"></p>

# Sparky

A desktop workspace for coding agents. This private edition pairs the T3 Code desktop shell with Sparky’s original Rust agent. The **Sparky** provider lets the model plan a change while the local agent runs tools in the open project.

## Choose a model

- **Connected Codex** delegates model turns to the existing Codex provider instance. Sign in there. Its own runner keeps the login; do not put a Codex token into the Sparky provider.
- **API providers:** add the selected provider’s key to the Sparky instance’s server-side environment or secret references. Supported routes include OpenAI, Cerebras, Groq, xAI/Grok, Anthropic, Gemini, Fireworks and Ollama Cloud. Local Ollama uses its local service. Groq and xAI are separate providers.
- The agent accepts text prompts. A missing key fails that route rather than falling back to a different account. Tool approvals, denials and cancellation use the desktop conversation.

## Build on Linux

Use the Node and pnpm versions in [package.json](./package.json), plus Rust and the native prerequisites in the [development runbook](./docs/operations/00_development.md). From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm run dist:desktop:linux
```

The artifact builder compiles the native agent from its locked Rust workspace and stages it with the desktop app. This branch does not publish a release, and it does not add mobile, pairing or remote-computer features.

[Source control](./docs/user/source-control.md) · [Permission modes](./docs/user/permission-modes.md) · [Documentation](./docs/README.md)

## Credits and licensing

The desktop shell is based on [T3 Code](https://github.com/pingdotgg/t3code). The native agent originated in [Sparky](https://github.com/Sparky-AI-agents/sparky). Retain the [desktop license](./LICENSE), the [agent license](./native/sparky-agent/LICENSE), and the third-party notices.
