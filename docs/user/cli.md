# CLI reference (`sparky`)

The `sparky` command runs and manages Sparky servers, background services, threads, workflows, and diagnostics. Run `sparky --help` or `sparky <command> --help` for full flags.

See [Install Sparky](./install.md#command-line) for installation (`curl -fsSL https://sparky.invalid/install.sh | sh`, `irm https://sparky.invalid/install.ps1 | iex`, or `npx sparky@latest`).

## Running and connecting

| Command                  | Description                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `sparky [path]` / `sparky start` | Start a foreground server and open the web app (optionally in a project directory).                                              |
| `sparky serve`               | Start the server without opening a browser (`--host`, `--port`, `--base-dir`).                     |
| `sparky app [path]`          | Open a directory as a project/thread in the running desktop app.                                                                 |

## Background service and updates

| Command               | Description                                                                                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sparky service`          | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `sparky update [version]` | Update `sparky` and the service (`--channel nightly`, `--allow-downgrade`, `--yes`).                                                                    |
| `sparky install`          | Install this version as the `sparky` command. To install the background service, run `sparky service install`.                                              |
| `sparky uninstall`        | Remove the launcher, background service, and downloaded versions (keeps `~/.sparky/userdata` and `service.env`).                                        |

## Threads, projects, and workflows

| Command       | Description                                                                                                                                                                                                                |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sparky thread`   | Script threads on the host (`start`, `send`, `show`, `configure`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-sparky-thread). |
| `sparky project`  | Manage projects on the host (e.g. `sparky project add <path> --track <folder>`).                                                                                                                                               |
| `sparky workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                                     |

## Environments, auth, themes, and policy

| Command          | Description                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sparky environment` | Name this environment on every device (`sparky environment name "Big Box"`, `--reset`). |
| `sparky auth`        | Manage pairing codes and sessions (`pairing create`, `session list/revoke/issue`). |
| `sparky theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                   |
| `sparky policy`      | Validate, inspect, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`).                                             |

## Diagnostics and maintenance

| Command            | Description                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------------- |
| `sparky doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `sparky browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `sparky browser open`  | Open a URL in the thread's built-in browser or the default browser; Linux terminals use it as `BROWSER`.   |
| `sparky trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `sparky triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the Sparky triage playbook.                    |
| `sparky feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
