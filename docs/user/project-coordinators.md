# Project coordinators

A project coordinator is one thread that runs a project's work through other threads. The coordinator and its workers share standing instructions and memory that you can read and edit.

## Set a coordinator

Open **Settings → Projects**, select the project and find **Coordinator**. Choose a thread from the project, then **Save**. **Open coordinator** goes to the thread. **Unlink** ends its role and keeps the thread. Each checkout has its own coordinator, because its files live on that machine.

## Follow the workers

The coordinator's **Subagents** panel groups its workers by status, as it does for [Commanders](./commanders.md). **Waiting on you** covers approvals, questions and sign-in requests. Threads it delegated to a linked environment appear in the same list, along with the threads those started.

- **Link existing thread** adds any thread, on any connected environment, as a worker.
- **Unlink worker** removes one from the list. The thread itself is not changed. Link it again to bring it back.

## Instructions and memory

The files are plain Markdown, and the settings page shows where they are stored:

- `INSTRUCTIONS.md` holds your standing instructions.
- `MEMORY.md` is the index of what the agents know. Agents always receive its first 200 lines or 16 KiB, whichever is shorter.
- Topic notes, such as `decisions.md`, are read only when an agent needs one.

Agents receive a file again only after it changes. If a file changed while you were editing it, your version is saved and the other one is kept beside it as a `-conflict-` copy.

Workers on another environment get a copy of the instructions and the index. The Sparky app makes that copy, so it must be open and connected to both environments.

## Fresh sessions

A long session costs more and loses focus. Set a token limit, or turn on the prompt cache option, and the coordinator's next turn starts a fresh provider session in the same thread. The new session receives the instructions, the memory index, the state of each worker and the most recent messages. Sparky waits while the coordinator has background work or a request for you.
