# FAQ

## Is Sparky a harness?

No. A harness turns an LLM into an agent (tools, execution loop, and results)—like Claude Code's Agent SDK or Codex App Server. Sparky drives those harnesses through one fast interface; it does not work without at least one installed agent.

Bring your own: Claude Code, Codex, Grok Build, OpenCode, Google Antigravity, Kiro, Pi, Muse Code, fx, or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers). (Longer read: [What is a harness?](https://sparky.gg/blog/post/what-is-a-harness))

## Why use Sparky instead of Claude Code or the Codex app?

- **Bring your own subscription**: Use Claude, Codex, and every other agent you already have installed in one place.
- **Open source (MIT)**: Fork the source code under your own branding if you ever want something different.

## Can I use Sparky with my Claude Code subscription?

Yes.

## How much does Sparky cost?

Nothing. You pay your own model/agent providers.

## Can I fork or redistribute Sparky?

Yes, for the source code. The [MIT License](https://github.com/Sparky-AI-agents/sparky/blob/main/LICENSE) covers source code only—not Sparky's trademarks, name, wordmark, logos, or icons. Any public fork or build must use its own branding and clearly state that it is unofficial and not affiliated with Sparky, Inc. See [TRADEMARK.md](https://github.com/Sparky-AI-agents/sparky/blob/main/TRADEMARK.md).

## Why is my Claude 5-hour limit draining so fast?

Since v0.1.7, Claude in Sparky drains your 5-hour limit at the same rate as Claude Code directly (an earlier Anthropic Agent SDK discrepancy has been resolved). If you still see it, [update Sparky](./updating.md) on the machine running your agents.

## Will I get banned for using my subscription?

No. Sparky stays within the TOS of Claude Code, Codex, Google Antigravity, Grok Build, and official ACP bindings.

## Can I add a bunch of accounts for one provider?

Sparky intentionally does not include an automatic multi-account switcher to avoid risking provider TOS bans. Adding a separate work/personal account is supported ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). For larger pools managed externally (e.g. via [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)), Sparky can display pooled limits under Usage ([Connect a hub](./usage.md#connect-a-cliproxyapi-hub)).

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Add another provider instance in **Settings → Providers** with its own environment variables and endpoint (your subscription setup stays untouched). See [OpenRouter for Claude](./providers-claude.md#openrouter-and-local-routers) and [Providers](./install.md#providers).

## Does Sparky support local models?

No. Sparky focuses on frontier coding agents.

## Does my code go to Sparky servers?

No. Code and prompts go directly from your machine to your chosen provider.

Sparky sends basic product usage events (provider, model, token totals—no prompts or file contents). Disable with `SPARKY_TELEMETRY_ENABLED=false` or `DO_NOT_TRACK=1`. See [Product usage data](./telemetry.md).

## Worktrees are eating my disk. How do I clean them up?

Enable automatic cleanup or run **Delete now** in **Settings → Worktrees → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes—on-device speech on macOS 26+ desktop, or through your environment. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

Yes, all three (desktop app and CLI). Note: there is no standalone `sparky` binary for Intel Macs (use the desktop app there), and Windows users can also run agents inside WSL. See [Install](./install.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (e.g. `codex login` or `claude auth login`) and set **Binary path** in **Settings → Providers** if needed.
