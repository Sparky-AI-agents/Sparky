# Commander

There is one Commander. It is an ordinary thread that runs work through other threads, and its user sees only what it sends them. The contracts are in [`commander.ts`](../../packages/contracts/src/commander.ts), and the rules server and clients share are in [`commanderChat.ts`](../../packages/shared/src/commanderChat.ts).

## Identity

The Commander is the thread whose id is `COMMANDER_THREAD_ID`, the same in every environment. A fixed id makes creating it idempotent and leaves no pointer to lose. It lives in the "No project" project, because a thread needs one.

- Its **name** is the thread title and its **model** is the thread's `modelSelection`, so rename and model change use the existing commands. Create it with `titleRenamed: true`, or title generation renames it.
- Its **picture** is `commanderChat.avatar`: a shipped picture or an uploaded attachment. Set it with `commanderAvatar` on `thread.metadata.update`. The server must claim an upload, or the 24-hour cleanup of pending uploads deletes it.
- `thread.commander-chat.clear` stops the turn, withdraws open decisions, sets `clearedAt` and starts the next turn with fresh context. It emits `thread.metadata-updated`. Cleared messages are hidden, not erased from the database.
- The server refuses to archive, delete, fork, move, settle or snooze it, and refuses to delete the project it lives in.

## Messages

The Commander sends with `commander_send`, which takes `CommanderSendInput`: text, media paths, buttons, and `withdraw`. Every other thread keeps `send_to_user` with its own input. Each tool is shown only to the right thread (`EnabledWhen`), and each handler refuses the wrong caller, so a thread that sees neither still cannot call the other.

A send is the server-only `commander.message.send` command, so it gets a receipt: each call gets its own command id, so a provider that resends the same call sends the message twice. The tool is not marked idempotent for that reason. It writes an assistant message with `sentToUser: true`. The tool result is not enough for three reasons: a button changes after the call ends, the "last text" fallback has no tool call, and providers report tool results differently. The fallback marks the turn's last assistant text the same way. Images and videos are copied into the attachment store and go in `attachments`, so they outlive the worktree they came from. The result returns the message id, which `withdraw` takes.

Buttons are a `decision` on that message:

| State                   | Set when                                                                       | Shows                              |
| ----------------------- | ------------------------------------------------------------------------------ | ---------------------------------- |
| `open`                  | It is sent.                                                                    | Buttons. Disabled while offline.   |
| `answered`              | A press is accepted.                                                           | The pressed one marked, all inert. |
| `outdated`, `replied`   | The user types a message while the decision is the newest message in the chat. | Inert, "You replied".              |
| `outdated`, `withdrawn` | The Commander withdraws it, or the chat is cleared.                            | Inert, "No longer needed".         |

When a user's message ends a run with no `commander_send` after it, `CommanderReactor` starts one follow-up turn; if that turn also sends nothing, its last text is shown as a message. Failed, interrupted and wake-started runs never remind. Commands are keyed by the user message, so a reminder happens at most once.

A press is a normal `message.dispatch` from the user: `text` is the label and `decisionAnswer` names the message. The server accepts it and marks the decision answered in one commit, and rejects a press on a decision that is not open. Two devices can therefore never both answer. `withMessageSenderNote` tells the model which message was answered. A client must not queue a press for later: an old "Merge" must not fire on reconnect.

## Approval

These calls wait for the user when the Commander or a thread it drives makes them (`CommanderApprovals.ts`): `pull_request_merge`, `sparky_project_delete`, `delete_scheduled_task`, `thread_merge_back` (the `merge_back` action), `queue_cancel` (cancelling a queued message) and `store_delete`. Calls from outside Sparky, and threads no Commander drives, are not gated.

- A `commander_send` may name `approves`: one button and the actions it covers. The decision keeps that record, so the user sees what the button covers. Pressing the button approves the actions. Other buttons approve nothing, and a later press on another answer, or a withdrawal, for the same target ends earlier button approvals.
- The user's own typed message approves a call that passes its id as `approvalMessageId`. The Commander sees that id on each message the user types in its chat. Only real user messages get one. A typed approval has no head check, since "merge it when CI passes" can cover later commits. A merge still needs `expectedHeadSha`, so the PR cannot move during the call.
- A button approval covers the head it names. A merge with a different `expectedHeadSha` is refused.
- An approval is spent once its call succeeds, so a failed call can be retried without asking again.
- A thread is driven by the Commander when the Commander started it, when it is a subagent or fork of one, or when an agent the Commander started set its current turn running with no user message in it. A worker's own call is refused until the user approves it, unless a real user message started its current turn.
- A schedule the Commander creates or changes is stamped: every run it starts, in its own new thread, is the Commander's, and the stamp stays when the user later edits it. A Commander-driven call cannot change a schedule that runs in a thread the user chose, nor run one now. A run-now the Commander starts counts as its own, without stamping the task. A schedule the user created and nobody changed runs as the user's standing instruction, ungated.
- The Commander cannot start workflows or answer workflow questions. The user does that.
- Each message the user types in the Commander's chat carries its id in the prompt, as a note the server adds. That id is what a typed approval names. Text the Commander reads that already contains the note marker is rewritten.
- Threads the Commander starts (`sparky_thread_launch`, `create_threads`) are marked as the Commander's. A thread the user took out of the group is not added again unless the user asks.

Limit: a shell can still run `gh pr merge` or `rm`. Only the Commander's instructions cover that, and the server cannot see it.

Known gap, linked environments: a worker the Commander drives on another linked environment is not recognised there, because a link carries the calling thread but not that it was started by the Commander. Gated calls from such a worker pass on that environment, so it does not ask the user. Closing it needs the link to carry the flag, which is a protocol change, so it is not in this change.

## What clients receive

The server filters, so older clients are covered too. For this thread it sends the thread, its runs, and the messages and items that pass `isCommanderChatMessage` and `isCommanderChatItem`. Every other record list is empty, and there are no text deltas. The filter applies to every way out: snapshots, bounded snapshots, history pages, live and replayed events, `getTurnItem`, command output, search, transcript and exports. The sidebar preview must come from a visible message.

Hiding has a cost: nobody can answer a card or an approval there. The Commander runs with full access where policy allows, and the server declines any request its provider raises, with a note to use `send_to_user`. Tools that show a card, such as `request_secret`, are refused. A worker asks instead, and the Commander links to that thread.

Status needs no new channel. `resolveCommanderPresence` derives it from thread shells and the provider list, which clients already hold:

- **Typing dots**: its own turn is running.
- **"Swarming"**: it is running, or a thread with `startedByCommander` is. The server sets that flag on threads the Commander starts, passes it over links, and never takes it from a client or copies it to a fork.
- **Notice**: usage limit, signed out, provider unavailable, or failed.

The model list offers providers with `supportsSparkyTools: true`, which the server sets from the adapter's `supportsMcpTools`.

## Several environments

A server cannot know which other environments its user has, so each one creates a Commander, and `commanderHome` picks the user's.

1. `resolveCommanderHome` gives the one to show. A stored choice wins, the latest first. Otherwise it is the one the user wrote to last, then the primary environment, then the oldest. Hide the others everywhere, including search and the command palette.
2. Once a client knows two, it stores the result as `commanderHome` on that environment and on each other one whose Commander has never been used. It never turns off a used one by itself. The user does that by choosing in the Commander's settings, which writes the choice to every connected environment.
3. An environment whose `commanderHome` names another stands down (`commanderStandsDown`): its Commander never wakes by itself. Without this, a hidden Commander would keep spending and answering permission requests.
4. If the home is not connected, the chat says which machine it lives on and offers to use this one. That starts with the other Commander's own chat. History does not move.

The Commander reaches other environments through environment links, as any agent does. An environment that a client is connected to but that is not linked to the home is out of its reach.

## Wake-ups

`CommanderReactor` (in `apps/server/src/commander`) wakes the Commander when a top-level thread finishes or fails, when it waits for an answer or permission, or when a linked pull request's checks or review change. It listens to live events only, so a restart replays nothing. The last state told per thread and per pull request is kept in `commander_wake_told`; a pull request's first sync is only a baseline. Wake-ups are delayed a few seconds so close events share one message, and they wait while the Commander runs or cannot run. A launch with `notifyOnCompletion` is reported by its own notice, so the reactor leaves that run out.

## The Commander's group

The Commander's thread and every thread it launches share one thread group, `COMMANDER_THREAD_GROUP` in [`orchestrationV2.ts`](../../packages/contracts/src/orchestrationV2.ts). Check membership with `isCommanderThreadGroup`, never by comparing ids. The id is reserved: the server refuses any other name or icon for it.

- It does not follow Labs → Thread groups. With the setting off, the server still accepts creating a thread in this group, joining it and leaving it. Every other group write is refused, and clients still see this group and no other.
- The Commander's thread joins it at creation and cannot leave or move.
- A thread launched from a thread in this group joins it, in any project. A fork of one joins no group. Only the user takes a thread out, and nothing puts it back: a retry of the join reuses the launch's command id, and messaging a thread never touches groups.
- To add a thread while the setting is off, send `thread.group.set` with this group. To remove it, send `thread.group.set` with `null` and `expectedGroup` set to this group.
- The sidebar needs the constant for the Commander's row and the helper to tell its members apart.

## Upgrade

The Commander's thread is the marker. If it exists at startup, the upgrade is done. Otherwise the server archives every thread that has `commander`, then creates the Commander last. A crash in between runs it again, and each archive uses a command id derived from its thread id, so its receipt makes a repeat do nothing. If a thread refuses to be archived, log it and go on. A thread the user unarchives later stays unarchived. The old `commanders` settings are dropped when their schema goes.

## Rule delivery

Every turn and every message a Commander sends during a turn carries its rule and notes (`commanderTurnEntries`). A compaction drops them from the provider's history, so each adapter sends them again when it can see the compaction:

- **Claude**: a SessionStart hook on compaction, so the running turn hears them at once; the next message resends them too.
- **Cursor, Muse, ACP, Pi**: a steer once the compaction completes.
- **Codex**: restores its additional context after a compaction, which carries the rule and notes.
- **OpenCode v1**: sends them with every message, and does not observe compaction.
- **OpenCode v2**: sees `session.compaction.ended` but does not resend at that point. The next message carries the rule and notes, so a turn still running after a compaction goes without until its next message. Resending needs a replay test that delivers the compaction events, which we do not have yet.

## Until it ships

The last thread to merge deletes this section.

| Owner    | Files                                                                                                                              |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Adapters | `apps/server/src/orchestration-v2/Adapters`, `packages/provider-*`. Decides how instructions and per-turn reminders are delivered. |
| Server   | The rest of `apps/server`, and `evals`. Decides what those instructions say, wake-ups, filtering, upgrade.                         |
| UI       | `apps/web`, `packages/client-runtime`, translations, `docs/user/commanders.md`.                                                    |
| Shared   | `packages/contracts`, `packages/shared`. Frozen: a change goes through the Commander thread, so both sides hear of it.             |

Server and adapters are done on this branch. What is left is UI, then the removal of the old contracts. The server went before the UI because the UI is empty without the thread.

Still to delete, each owner in its own files:

- **UI:** `commanderSettings.ts`, `commanderSetup.logic.ts`, `CommanderSetupTranscript`, `useCommanderSetupChat`, `CommanderEditorDialog`, the persona list in `CommandersSettingsPanel`, "New thread as" in `CommandPalette`, `/commander` in the composer, and `commanderId` in `operations/commands.ts`. `isCommanderThread` in `threadSettled.ts` becomes the one in `commanderChat.ts`.
- **Shared, last:** in `commander.ts`, `Commander`, `CommanderId` and the role and instruction limits; `commander` on the thread, shell, patch, `thread.create` and `delegated_task.request`; `commanderId` on launch; `commanders` in settings and project overrides; and all of `commanders.ts` except `commanderNotesContext`.

Notes (`commanderNotes`) stay: they are the Commander's memory across compactions and clears. Their check changes from "wears a Commander" to `isCommanderThread`.
