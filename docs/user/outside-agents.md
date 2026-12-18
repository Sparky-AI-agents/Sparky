# Outside agents

Connect external agents (Claude Code or Codex in your terminal, ChatGPT, or any OAuth-capable MCP client) to your Sparky environment over MCP to read projects/threads, launch and message threads, and monitor events.

## Quick setup

Open the command palette (`Cmd/Ctrl+K`) and run **Use Sparky in another app (MCP)** (or open **Settings → Sharing & access**), pick your app, and follow the prompts.

- On a headless host, run `sparky mcp url` to print the running server's MCP endpoint.

### CLI clients and ChatGPT

- **Claude Code**:
  ```sh
  claude mcp add --transport http sparky https://<environment-address>/mcp
  claude mcp login sparky   # add --no-browser on headless hosts
  ```
- **Codex**:
  ```sh
  codex mcp add sparky --url https://<environment-address>/mcp
  codex mcp login sparky    # add --no-browser on headless hosts
  ```

## Approve access and permissions

The first time an outside agent connects, approve its sign-in page (via an already-authorized browser).

- **Read only**: Inspect projects, threads, providers, and models.
- **Supervised → Full access**: Also launch, message, and stop threads up to the granted permission mode. Managing [workflow runs](./workflows.md) or using approval-skipping agent modes requires **Full access** (or your policy's maximum mode).
- Sign-ins last **30 days**; revoke anytime in **Settings → Sharing & access**.

## Available tools and limits

Tools that act as a running Sparky thread (`delegate_task`, `create_threads`, `request_secret`, `html_render`, `preview_*`, `device_*`, `sparky_worktree_handoff`) only work for agents running **inside** Sparky.

- Use `sparky_thread_launch` + `sparky_thread_wait` / `sparky_thread_read` to run and follow work.
- Pass `projectId` or `threadId` explicitly (or `allProjects: true` on `sparky_thread_list`).
- **MCP Events (`io.modelcontextprotocol/events`)**: Bots can poll, stream, or subscribe via HTTPS webhooks (up to 1-hour leases; latest 1,000 milestones buffered in memory) for turn, approval, guest, PR watch, and workflow events. For local webhook testing, set `SPARKY_MCP_WEBHOOK_ALLOWED_HOSTS=localhost,127.0.0.1` on the server.

## Host scripts (`sparky thread`)

On the server machine itself, drive threads directly without OAuth:

```sh
id=$(sparky thread start . "Find why the tests are slow")
sparky thread send "$id" "Now fix it" --wait
sparky thread show "$id"
sparky thread configure "$id" --provider codex --model gpt-5.5
sparky thread list
```

- Pass `--worktree <base-branch>`, `--title` / `--generate-title`, `--provider <id> --model <slug>`, `--option id=value` (e.g. `reasoningEffort=high` for Codex, `effort=high` for Claude), or `-` to read the prompt from stdin.
- `--wait` prints the reply and exits `1` on failure/stop or `2` when waiting for user input. Add `--json` for structured output including the thread ID.
- `sparky thread configure` prints a thread's provider and model. With `--provider` and `--model` (and `--option`), it saves them right away, as the `sparky_thread_configure` tool does. A running turn keeps its model, and the next turn uses the new one. A running turn blocks a provider change.
- `sparky thread list` shows a thread that asked a question as `needs input`. `sparky thread send` answers that question instead of queuing a new turn.
