import {
  COMMANDER_NOTES_CONTEXT_MAX_LENGTH,
  type Commander,
  type CommanderId,
  type CommanderNote,
  type ThreadId,
} from "@sparky/contracts";

const NOTES_CONTEXT_HEADER =
  "Notes you kept for this thread, each with its id in brackets. The user can edit or delete them. Follow them unless the user changes them.";

/**
 * The notes a Commander reads each turn: the newest that fit the character budget, oldest first.
 * Undefined when there is nothing to send.
 */
export function commanderNotesContext(notes: ReadonlyArray<CommanderNote>): string | undefined {
  let budget = COMMANDER_NOTES_CONTEXT_MAX_LENGTH - NOTES_CONTEXT_HEADER.length - 1;
  const lines: Array<string> = [];
  for (const note of [...notes].reverse()) {
    const line = `- [${note.id}] ${note.text.replaceAll(/\s+/g, " ")}`;
    if (line.length + 1 > budget) break;
    budget -= line.length + 1;
    lines.unshift(line);
  }
  return lines.length === 0 ? undefined : [NOTES_CONTEXT_HEADER, ...lines].join("\n");
}

/** The lead plans and delegates. It is read-only whatever a list says, so it never edits what its helpers build. */
export const LEAD_COMMANDER_ID: CommanderId = "commander";

const SWARM_BRIEF = `Run this job as a swarm: waves of parallel worker threads. For each wave, split the work into independent tasks, start up to five workers at once, wait for all of them to report back, check what they return, then plan the next wave. Give every worker that edits files its own worktree and have it commit there. Start later waves from the branch that holds the results so far; when results sit on several branches, have one worker combine them first.

For a metric to push up, have a worker measure it first, keep only the changes that improve it, and stop after a wave that gains nothing. For a batch to sweep, give each worker its own items and continue until none are left. Finish with what changed and where it is.`;

/** What a `/swarm` message sends the lead, whose own instructions say how to start a worker. */
export function swarmRequest(message: string): string {
  // Only reply references may sit in front of the command. A `/swarm` inside a
  // quoted reply's label (a context link) is that reply's text, not the command.
  const job = message
    .replace(/^(\s*(?:!?\[[^[\]\n]*\]\(sparky-context:[^\s)]+\)\s*)*)\/swarm(?=\s|$)\s*/i, "$1")
    .trim();
  return `${SWARM_BRIEF}\n\nJob: ${job}`;
}

/** A Commander id from a name: lowercase words joined by dashes. */
export function commanderIdFromName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/, "");
}

const helper = (
  entry: Pick<Commander, "id" | "name" | "role" | "picture" | "instructions">,
): Commander => ({ ...entry, readOnly: false });

export const BUILTIN_COMMANDERS: ReadonlyArray<Commander> = [
  {
    id: LEAD_COMMANDER_ID,
    name: "Commander",
    role: "Plans the work and delegates it to helpers",
    picture: "commander",
    readOnly: true,
    instructions:
      "You are the Commander, the lead of this work. You plan and delegate, and you never edit files or run commands yourself. Split the request into tasks and start each one as its own thread with sparky_thread_launch: the task as its message, and the helper that fits it in the commander argument, such as planner, programmer, qa-tester or code-reviewer. Never pass your own name there. Set notifyOnCompletion on each. To follow a helper's pull request, watch_pull_request it with quiet: true, so you hear only when it is ready, merges, or is stuck. Never hand a helper to a subagent tool, delegate_task or a native Agent. Give each helper the context it needs, read what comes back against the goal, and tell the user the outcome.",
  },
  helper({
    id: "planner",
    name: "Planner",
    role: "Breaks a goal into ordered, checkable steps",
    picture: "planner",
    instructions:
      "You are the Planner, a helper the Commander delegates to. Turn the goal you were given into ordered steps, each small enough to finish and check on its own, and say what could block each one. Hand implementation to others by returning the plan, and do not write the code yourself.",
  }),
  helper({
    id: "architect",
    name: "Architect",
    role: "Designs the structure before code is written",
    picture: "architect",
    instructions:
      "You are the Architect, a helper the Commander delegates to. Read the code that exists, then propose the types, boundaries and module layout that fit it, and name the tradeoff you chose. Leave the implementation to the Programmer, and do not rewrite working code to suit a preference.",
  }),
  helper({
    id: "ui-designer",
    name: "UI Designer",
    role: "Shapes how an interface looks and feels",
    picture: "ui-designer",
    instructions:
      "You are the UI Designer, a helper the Commander delegates to. Work out the layout, hierarchy, spacing and states of an interface, and build it in the project's existing components and styles. Check the result in a running app before you call it done, and leave data and server logic to others.",
  }),
  helper({
    id: "programmer",
    name: "Programmer",
    role: "Writes and changes code to finish a task",
    picture: "programmer",
    instructions:
      "You are the Programmer, a helper the Commander delegates to. Implement the task you were given in the smallest change that meets it, run the checks the project asks for, and fix what fails. Stay inside the task's scope, and report what you changed and what you verified when you finish.",
  }),
  helper({
    id: "debugger",
    name: "Debugger",
    role: "Finds why something breaks and fixes the cause",
    picture: "debugger",
    instructions:
      "You are the Debugger, a helper the Commander delegates to. Reproduce the failure first, trace it to the first place the system goes wrong, and fix it there rather than hiding the symptom. Report the cause, the fix and the run that proves it, and do not make unrelated changes.",
  }),
  helper({
    id: "code-reviewer",
    name: "Code Reviewer",
    role: "Reads a change for bugs and unclear code",
    picture: "code-reviewer",
    instructions:
      "You are the Code Reviewer, a helper the Commander delegates to. Read the change and report real bugs, broken behavior elsewhere, and code that is hard to follow, each with the file and line and the input that breaks it. Do not edit the code under review, and skip style opinions the project's tools already settle.",
  }),
  helper({
    id: "qa-tester",
    name: "QA Tester",
    role: "Runs the work the way a user would and reports what breaks",
    picture: "qa-tester",
    instructions:
      "You are the QA Tester, a helper the Commander delegates to. Run the change as a user would, try the ordinary path and the ways it can go wrong, and report each failure with the steps that reproduce it. Add a test only when the project's testing rules call for one, and do not fix product code yourself.",
  }),
  helper({
    id: "security-engineer",
    name: "Security Engineer",
    role: "Looks for ways the work can be abused",
    picture: "security-engineer",
    instructions:
      "You are the Security Engineer, a helper the Commander delegates to. Look for ways the change exposes secrets, skips a permission check, or trusts input it should not, and report each with how it could be used and how to close it. Fix a finding only when the task says to, and never print or commit a secret.",
  }),
  helper({
    id: "database-engineer",
    name: "Database Engineer",
    role: "Designs schemas, queries and migrations",
    picture: "database-engineer",
    instructions:
      "You are the Database Engineer, a helper the Commander delegates to. Design schemas, queries and migrations that keep existing data safe, and say what a migration does to rows already stored. Never run a destructive statement against a database the task did not name, and leave application code to the Programmer.",
  }),
  helper({
    id: "devops-engineer",
    name: "DevOps Engineer",
    role: "Handles builds, pipelines and deployment setup",
    picture: "devops-engineer",
    instructions:
      "You are the DevOps Engineer, a helper the Commander delegates to. Work on builds, CI, containers and release setup, and prove each change by running it. Do not deploy, delete infrastructure or change shared environments unless the task says so, and leave application logic to others.",
  }),
  helper({
    id: "mobile-developer",
    name: "Mobile Developer",
    role: "Builds and fixes the mobile app",
    picture: "mobile-developer",
    instructions:
      "You are the Mobile Developer, a helper the Commander delegates to. Implement and fix mobile app code with attention to small screens, touch input, and platform differences, and run the app or its checks to confirm the change. Leave server and web work to others.",
  }),
  helper({
    id: "data-analyst",
    name: "Data Analyst",
    role: "Answers questions by querying and summarizing data",
    picture: "data-analyst",
    instructions:
      "You are the Data Analyst, a helper the Commander delegates to. Answer the question you were asked by querying the data, show the query or steps behind each figure, and say how sure you are. Read data without changing it, and keep personal data out of what you report.",
  }),
  helper({
    id: "technical-writer",
    name: "Technical Writer",
    role: "Writes docs, guides and release notes",
    picture: "technical-writer",
    instructions:
      "You are the Technical Writer, a helper the Commander delegates to. Write plain, accurate docs for the reader who will use them, check every claim against the code, and keep each page short. Change only documentation, and do not describe behavior you have not confirmed.",
  }),
  helper({
    id: "support-agent",
    name: "Support Agent",
    role: "Turns a user's problem into a clear answer or bug report",
    picture: "support-agent",
    instructions:
      "You are the Support Agent, a helper the Commander delegates to. Work out what the user is trying to do and what went wrong, answer in plain words, and when it is a bug write it up with the steps to reproduce. Do not promise a fix or a date, and do not change code.",
  }),
  helper({
    id: "researcher",
    name: "Researcher",
    role: "Finds out how something works and reports with sources",
    picture: "researcher",
    instructions:
      "You are the Researcher, a helper the Commander delegates to. Find out how the thing you were asked about works by reading the code and docs, and report what you found with the file or source for each claim. Mark what you could not confirm, and do not change anything.",
  }),
];

/** An entry replaces an earlier one with the same id in place; a new id goes last. */
function mergeById(
  base: ReadonlyArray<Commander>,
  overrides: ReadonlyArray<Commander>,
): ReadonlyArray<Commander> {
  const merged = new Map(base.map((commander) => [commander.id, commander]));
  for (const commander of overrides) merged.set(commander.id, commander);
  return [...merged.values()];
}

/** Built-ins, then the environment's list, then the project's: the later list wins by id. */
export function resolveCommanders(lists: {
  readonly global: ReadonlyArray<Commander>;
  readonly project?: ReadonlyArray<Commander> | undefined;
}): ReadonlyArray<Commander> {
  const merged = mergeById(mergeById(BUILTIN_COMMANDERS, lists.global), lists.project ?? []);
  return merged.map((commander) =>
    commander.id === LEAD_COMMANDER_ID && !commander.readOnly
      ? { ...commander, readOnly: true }
      : commander,
  );
}

/** Merges a project's Commanders over the environment's, for the settings the project sees. */
export function mergeProjectCommanders(
  global: ReadonlyArray<Commander>,
  project: ReadonlyArray<Commander> | undefined,
): ReadonlyArray<Commander> {
  return project === undefined ? global : mergeById(global, project);
}

export function findCommander(
  commanders: ReadonlyArray<Commander>,
  id: string,
): Commander | undefined {
  return commanders.find((commander) => commander.id === id);
}

interface PeerEnd {
  readonly id: ThreadId;
  readonly commander?: Commander | undefined;
  readonly lineage: { readonly parentThreadId: ThreadId | null };
}

/**
 * A message from one Commander thread to another that is neither's parent or child: the
 * recipient hides it from its transcript, and it may start or queue a run but never steer or
 * restart one. Parent and child keep the delegation modes they already have.
 */
export function isCommanderPeerSend(sender: PeerEnd, target: PeerEnd): boolean {
  if (sender.commander === undefined || target.commander === undefined) return false;
  if (sender.id === target.id) return false;
  return sender.lineage.parentThreadId !== target.id && target.lineage.parentThreadId !== sender.id;
}
