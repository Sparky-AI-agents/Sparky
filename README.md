<p align="center"><img src="./assets/prod/sparky-mark.png" alt="Sparky mark" width="88" height="88"></p>

# Sparky

A desktop workspace for coding agents. This private edition pairs the T3 Code desktop shell with Sparky’s original Rust agent. The **Sparky** provider lets the model plan a change while the local agent runs tools in the open project.

![Sparky’s Linux web client after a local provider answered a test prompt](./.github/readme/hero.webp)

The screenshots show the real Linux preview, not a mockup or an Electron-window capture. In this run the packaged server and native agent completed a chat using a **local model fixture**, not a paid model or a signed-in account.

## Choose a model

- **Connected Codex** delegates model turns to the existing Codex provider instance. Sign in there. Its own runner keeps the login; do not put a Codex token into the Sparky provider.
- **API providers:** add the selected provider’s key to the Sparky instance’s server-side environment or secret references. Supported routes include OpenAI, Cerebras, Groq, xAI/Grok, Anthropic, Gemini, Fireworks and Ollama Cloud. Local Ollama uses its local service. Groq and xAI are separate providers.
- The agent accepts text prompts. A missing key fails that route rather than falling back to a different account. Tool approvals, denials and cancellation use the desktop conversation.

![Connected and API-key routes in Sparky’s model picker](./.github/readme/sparky-model-picker.webp)

For a supported non-default host account, the route format is `connected/<provider-instance-id>/<model-slug>`. The server resolves only the instance and model selected for the active project. A disabled account, stale model, or unsupported runner fails the request; there is no token import.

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
