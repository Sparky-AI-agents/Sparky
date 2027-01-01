# Commanders

A Commander is a named persona with a picture. You can start a thread as one, and the lead Commander can hand work to helpers that wear their own pictures.

## Start a thread as a Commander

- **In a new thread's composer**, type `/commander`. A short chat appears in the conversation: the guide asks for a name, then for a picture. Type the picture's number (1 to 16) or click it. The picture only sets how the Commander looks: next, describe its job in a sentence or two, then say whether it should be read-only. When the Commander is ready, choose **Start a thread as** its name to open a new thread with it, or **Create another**. Type `cancel` or press **Escape** to stop at any point. Nothing from this chat goes to the model.
- **From the command palette**, run **New thread as** and the Commander's name.

The thread keeps the Commander you picked, and its picture shows in the sidebar and the thread header. The thread keeps its own copy of the Commander, so editing or deleting the Commander later does not change that thread.

## The built-in Commanders

Sparky ships sixteen Commanders. The **Commander** is the lead. The other fifteen are helpers: Planner, Architect, UI Designer, Programmer, Debugger, Code Reviewer, QA Tester, Security Engineer, Database Engineer, DevOps Engineer, Mobile Developer, Data Analyst, Technical Writer, Support Agent and Researcher.

You can start a thread as any of them.

## What the lead does

The lead Commander plans the work and delegates it. It splits a request into tasks and hands each one to a helper with `delegate_task`, naming the Commander that fits. Each helper runs as its own thread with that Commander's picture. The lead checks what comes back against your goal and tells you the outcome.

Open the **Subagents** panel in a Commander's thread to see its workers grouped by status: **Working**, **Waiting on you**, **Failed**, **Ready for review**, and **Idle or resolved**. Click a worker to open its thread. A finished worker stays under **Ready for review** until you open it.

The lead is read-only: it does not edit files or run commands itself, so the helpers do the building.

## The job board

A Commander's thread has a **Jobs** tab in the side panel. Open it from the button in the thread's top bar, the panel's add-tab menu, or the command palette's **Show jobs**. Closing the tab hides it, and each thread remembers its own choice.

- **Waiting on you** lists questions the Commander left for you that do not stop its work. Choose one of its answers or type your own. Your answer goes to the Commander as a message, and the question closes. Dismiss a question you no longer need.
- **Jobs** lists the workers the Commander started, most urgent first: needs you, failed, working, waiting for checks, then done. Each row shows its model and pull request. Click a row to open that thread. Finished workers sit under **Done**.

With the tab hidden, its button shows how many questions are waiting. To turn the job board off, open **Settings → Commanders** and switch **Job board** off. It applies to that environment. The tab, button and command go away, the Commander stops asking through the board and asks in chat, and open questions come back when you turn it on again.

## Workers in the sidebar

The workers a Commander starts join a group that its thread leads. The Commander keeps its normal thread row, and its workers stay folded under it. While they are folded, the row shows the most urgent status among the Commander and its workers, such as one that waits on you or has failed. Click the chevron on the Commander's picture to show or hide the workers, or click the row to open its chat.

Right-click the row for the thread's usual menu. Everything there acts on the Commander's thread only, except the **Group** submenu, which acts on the Commander and its workers together. Drag the row to move the whole group.

If the Commander's thread is settled, archived, or filtered out of the sidebar, the group shows an ordinary heading instead. Groups made before this change keep their ordinary heading.

## Swarms

For a big job, such as a metric to push up or a long batch to work through, type `/swarm` and the job in a new thread's composer. The thread starts as the lead Commander, which splits the job into waves of up to five helper threads that run in parallel. It checks each wave's results before it plans the next one, and stops when the batch is done or the metric stops improving.

`/swarm` also works in a thread that already is the lead Commander's. It runs on one model, so turn off multiple models first. A swarm starts many threads and can use a lot of your provider's limits.

## Your own Commanders

Open **Settings → Commanders** to see the built-ins and your own.

- **Scope.** With **All projects** selected, you edit the environment's list, which every project on that environment sees. With a project selected, you edit that project's list.
- **Overriding.** A Commander with the same id as another replaces it in that scope. A project's Commander with the same id as one in the environment list replaces it for that project. Overriding a built-in works the same way, and **Reset** puts the built-in back.
- **Create and edit.** Give each Commander a name, a one-line role, one of the sixteen pictures and its instructions. Read-only is on for any Commander that should plan and delegate without editing.
- **Delete.** Deleting a Commander removes it from the list. Threads that already wear it keep their copy.
- **Deleting a thread.** When you delete a thread that wears a custom Commander, and no other thread still wears it, Sparky asks whether to delete that Commander from Settings too. Deleting it frees its name and removes its saved instructions. Choose to keep it if you may use it again. Built-in Commanders are never removed this way.

## Commanders messaging each other

A Commander thread can message another Commander's thread in the same environment, including one in another project. The message starts an idle thread's turn, or joins a busy one. It cannot restart another Commander or cut off its turn. Messages between Commanders stay out of the receiving thread's transcript. The agent there still reads them, and they stay in the event history for audit. Delegated work keeps its own rules.

## Read-only

A read-only Commander is not allowed to change files or run commands itself.

- **Claude, Cursor, Muse Code, OpenCode and Pi:** Sparky blocks the editing and shell tools, so the Commander cannot use them even if asked.
- **Codex:** Commands run in Codex's read-only sandbox. The Commander can look around with them but cannot change files.
- **Antigravity, Kiro, fx and other ACP agents:** Sparky only tells the agent to stay read-only. The agent follows that instruction, but Sparky cannot block its tools.

## Related

- [Subagents and delegation](./subagents.md)
- [Permission modes](./permission-modes.md)
