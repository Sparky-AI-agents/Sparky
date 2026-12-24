import { assert, it } from "@effect/vitest";
import {
  COMMANDER_THREAD_ID,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type ThreadId,
} from "@sparky/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { type CommanderReactorDeps, makeCommanderReactor } from "./CommanderReactor.ts";
import type { CommanderWakeLedgerShape } from "./CommanderWakeLedger.ts";

class ProviderDown extends Schema.TaggedError<ProviderDown>()("ProviderDown", {
  message: Schema.String,
}) {}

type Dispatched = {
  readonly type: string;
  readonly commandId: string;
  readonly messageId?: string;
  readonly text?: string;
  readonly threadId: string;
};

const T = (id: string) => id as ThreadId;
const COMMANDER = COMMANDER_THREAD_ID;

const topLevel = (id: string, title: string, subagent = false) =>
  ({
    id: T(id),
    title,
    archivedAt: null,
    deletedAt: null,
    pullRequests: [],
    lineage: {
      parentThreadId: subagent ? COMMANDER : null,
      relationshipToParent: subagent ? "subagent" : "none",
      sideChat: false,
      workflowStep: false,
    },
  }) as unknown as OrchestrationV2AppThread;

const run = (input: {
  readonly id: string;
  readonly threadId?: string;
  readonly status: string;
  readonly userMessageId?: string;
  readonly ordinal?: number;
}) =>
  ({
    id: input.id,
    threadId: input.threadId ?? COMMANDER,
    status: input.status,
    userMessageId: input.userMessageId ?? "user-1",
    ordinal: input.ordinal ?? 1,
  }) as unknown as OrchestrationV2Run;

const message = (input: {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly createdBy?: "user" | "agent";
  readonly at: number;
  readonly runId?: string | null;
  readonly sentToUser?: boolean;
  readonly text?: string;
}) =>
  ({
    id: input.id,
    role: input.role,
    createdBy: input.createdBy ?? (input.role === "user" ? "user" : "agent"),
    createdAt: DateTime.makeUnsafe(input.at),
    runId: input.runId ?? null,
    sentToUser: input.sentToUser,
    text: input.text ?? "",
  }) as unknown as OrchestrationV2ConversationMessage;

const runEvent = (threadId: string, payload: OrchestrationV2Run) =>
  ({ type: "run.updated", threadId, payload }) as unknown as OrchestrationV2DomainEvent;

const prEvent = (thread: OrchestrationV2AppThread) =>
  ({
    type: "thread.pull-request-synced",
    threadId: thread.id,
    payload: thread,
  }) as unknown as OrchestrationV2DomainEvent;

const prThread = (id: string, checks: string, review = "review-required") =>
  ({
    ...topLevel(id, "Add search"),
    pullRequests: [
      {
        host: "github.com",
        repository: "acme/web",
        number: 7,
        url: "https://github.com/acme/web/pull/7",
        source: "agent",
        linkedAt: "2026-12-01T00:00:00.000Z",
        stack: null,
        snapshot: {
          state: "open",
          isDraft: false,
          checksState: checks,
          reviewDecision: review,
        },
      },
    ],
  }) as unknown as OrchestrationV2AppThread;

/** A fake world: the projections, the orchestrator's dispatches and the ledger. */
const makeWorld = () => {
  const threads = new Map<string, OrchestrationV2AppThread>();
  const runs = new Map<string, OrchestrationV2Run[]>();
  const messages = new Map<string, OrchestrationV2ConversationMessage[]>();
  const sent: Dispatched[] = [];
  const told = new Map<string, string>();
  let standing = false;
  let failures = 0;
  let attempts = 0;

  const engine = {
    dispatch: (command: Dispatched) => {
      attempts += 1;
      if (failures > 0) {
        failures -= 1;
        return Effect.fail(new ProviderDown({ message: "provider down" })) as never;
      }
      sent.push(command);
      return Effect.void as never;
    },
    streamDomainEvents: Stream.empty,
  };
  const projections = {
    findThread: (threadId: string) => Effect.succeed(threads.get(threadId) ?? null),
    getThreadRecords: (
      threadId: string,
      _fields: ReadonlyArray<string>,
      filter?: { readonly recentMessageLimit?: number },
    ) => {
      const all = messages.get(threadId) ?? [];
      const limit = filter?.recentMessageLimit;
      return Effect.succeed({
        thread: threads.get(threadId),
        runs: runs.get(threadId) ?? [],
        messages: limit === undefined ? all : all.slice(-limit),
      });
    },
  };
  const ledger: CommanderWakeLedgerShape = {
    get: (key) => Effect.sync(() => told.get(key) ?? null),
    set: (key, value) =>
      Effect.sync(() => {
        told.set(key, value);
      }),
  };
  const deps = {
    engine,
    projections,
    ledger,
    standsDown: Effect.sync(() => standing),
  } as unknown as CommanderReactorDeps;

  return {
    threads,
    runs,
    messages,
    sent,
    told,
    deps,
    setStanding: (value: boolean) => {
      standing = value;
    },
    failNext: (count: number) => {
      failures = count;
    },
    attempts: () => attempts,
    reactor: () => makeCommanderReactor(deps),
  };
};

const wakes = (sent: ReadonlyArray<Dispatched>) =>
  sent.filter((command) => command.commandId.startsWith("server:commander-wake:"));

const setCommanderRuns = (world: ReturnType<typeof makeWorld>, list: OrchestrationV2Run[]) => {
  world.runs.set(COMMANDER, list);
};

// Part 2: the reply reminder.

it.effect(
  "a user's message whose run ends without a reply gets one reminder, keyed to that message",
  () =>
    Effect.gen(function* () {
      const world = makeWorld();
      world.messages.set(COMMANDER, [
        message({ id: "user-1", role: "user", at: 1000, text: "hi" }),
        message({ id: "a1", role: "assistant", at: 1500, runId: "r1", text: "Working on it" }),
      ]);
      const { handle } = world.reactor();
      yield* handle(
        runEvent(COMMANDER, run({ id: "r1", status: "completed", userMessageId: "user-1" })),
      );
      assert.deepEqual(
        world.sent.map((command) => [command.type, command.commandId]),
        [["message.dispatch", "server:commander-reminder:user-1"]],
      );
    }),
);

it.effect("a reminder turn that sends nothing shows its last assistant text as a message", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    world.messages.set(COMMANDER, [
      message({ id: "user-1", role: "user", at: 1000 }),
      message({ id: "message:commander-reminder:user-1", role: "user", at: 2000 }),
      message({ id: "a2", role: "assistant", at: 2500, runId: "r2", text: "Here is the answer" }),
    ]);
    const { handle } = world.reactor();
    yield* handle(
      runEvent(
        COMMANDER,
        run({ id: "r2", status: "completed", userMessageId: "message:commander-reminder:user-1" }),
      ),
    );
    assert.deepEqual(
      world.sent.map((command) => [command.type, command.commandId, command.text]),
      [["commander.message.send", "server:commander-fallback:r2", "Here is the answer"]],
    );
  }),
);

it.effect("a reminder turn with no text shows nothing extra", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    world.messages.set(COMMANDER, [
      message({ id: "user-1", role: "user", at: 1000 }),
      message({ id: "message:commander-reminder:user-1", role: "user", at: 2000 }),
    ]);
    const { handle } = world.reactor();
    yield* handle(
      runEvent(
        COMMANDER,
        run({ id: "r2", status: "completed", userMessageId: "message:commander-reminder:user-1" }),
      ),
    );
    assert.deepEqual(world.sent, []);
  }),
);

it.effect("failed, interrupted and cancelled runs never remind", () =>
  Effect.gen(function* () {
    for (const status of ["failed", "interrupted", "cancelled"]) {
      const world = makeWorld();
      world.messages.set(COMMANDER, [message({ id: "user-1", role: "user", at: 1000 })]);
      yield* world.reactor().handle(runEvent(COMMANDER, run({ id: "r1", status })));
      assert.deepEqual(world.sent, [], status);
    }
  }),
);

it.effect("a run that a wake-up started never reminds", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    world.messages.set(COMMANDER, [
      message({ id: "message:commander-wake:abc", role: "user", at: 1000 }),
    ]);
    yield* world
      .reactor()
      .handle(
        runEvent(
          COMMANDER,
          run({ id: "r1", status: "completed", userMessageId: "message:commander-wake:abc" }),
        ),
      );
    assert.deepEqual(world.sent, []);
  }),
);

it.effect("a newer run already waiting blocks the reminder", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    world.messages.set(COMMANDER, [message({ id: "user-1", role: "user", at: 1000 })]);
    setCommanderRuns(world, [run({ id: "r3", status: "queued", userMessageId: "user-2" })]);
    yield* world.reactor().handle(runEvent(COMMANDER, run({ id: "r1", status: "completed" })));
    assert.deepEqual(world.sent, []);
  }),
);

it.effect("a reply sent after the user's message means no reminder", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    world.messages.set(COMMANDER, [
      message({ id: "user-1", role: "user", at: 1000 }),
      message({
        id: "a1",
        role: "assistant",
        at: 1500,
        runId: "r1",
        sentToUser: true,
        text: "Done.",
      }),
    ]);
    yield* world.reactor().handle(runEvent(COMMANDER, run({ id: "r1", status: "completed" })));
    assert.deepEqual(world.sent, []);
  }),
);

// Part 3: wake-ups.

it.effect(
  "a finished top-level thread wakes the Commander once, after the debounce, marked as Sparky's",
  () =>
    Effect.gen(function* () {
      const world = makeWorld();
      world.threads.set("t1", topLevel("t1", "Fix login"));
      const { handle, tick } = world.reactor();
      yield* handle(runEvent("t1", run({ id: "r9", threadId: "t1", status: "completed" })));
      yield* tick;
      assert.deepEqual(wakes(world.sent), []);
      yield* TestClock.adjust("3 seconds");
      yield* tick;
      const [wake] = wakes(world.sent);
      assert.equal(world.sent.length, 1);
      assert.isDefined(wake);
      assert.equal(wake?.type, "message.dispatch");
      assert.include(wake?.text ?? "", 'Thread t1 "Fix login" finished.');
      assert.include(wake?.text ?? "", "Sparky sent this wake-up, not the user.");
    }),
);

it.effect("events close together become one wake-up listing them all", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    world.threads.set("t1", topLevel("t1", "Fix login"));
    world.threads.set("t2", topLevel("t2", "Add search"));
    const { handle, tick } = world.reactor();
    yield* handle(runEvent("t1", run({ id: "r1", threadId: "t1", status: "completed" })));
    yield* TestClock.adjust("1 second");
    yield* handle(runEvent("t2", run({ id: "r2", threadId: "t2", status: "failed" })));
    yield* TestClock.adjust("1 second");
    yield* tick;
    assert.deepEqual(wakes(world.sent), []);
    yield* TestClock.adjust("1 second");
    yield* tick;
    assert.equal(wakes(world.sent).length, 1);
    const text = wakes(world.sent)[0]?.text ?? "";
    assert.include(text, "Fix login");
    assert.include(text, "Add search");
  }),
);

it.effect("subagent threads do not wake the Commander", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    world.threads.set("sub", topLevel("sub", "Child work", true));
    const { handle, tick } = world.reactor();
    yield* handle(runEvent("sub", run({ id: "r1", threadId: "sub", status: "completed" })));
    yield* TestClock.adjust("5 seconds");
    yield* tick;
    assert.deepEqual(wakes(world.sent), []);
  }),
);

it.effect("the Commander's own runs never wake it", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    world.messages.set(COMMANDER, [
      message({ id: "user-1", role: "user", at: 1000 }),
      message({ id: "a1", role: "assistant", at: 1500, runId: "r1", sentToUser: true, text: "Ok" }),
    ]);
    const { handle, tick } = world.reactor();
    yield* handle(runEvent(COMMANDER, run({ id: "r1", status: "completed" })));
    yield* TestClock.adjust("5 seconds");
    yield* tick;
    assert.deepEqual(wakes(world.sent), []);
  }),
);

it.effect("nothing new means no wake; a pull request's first sync is its baseline", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    const { handle, tick } = world.reactor();
    yield* handle(prEvent(prThread("t1", "pending")));
    yield* TestClock.adjust("5 seconds");
    yield* tick;
    assert.deepEqual(wakes(world.sent), []);

    yield* handle(prEvent(prThread("t1", "passing")));
    yield* TestClock.adjust("3 seconds");
    yield* tick;
    assert.equal(wakes(world.sent).length, 1);
    assert.include(wakes(world.sent)[0]?.text ?? "", "https://github.com/acme/web/pull/7");

    yield* handle(prEvent(prThread("t1", "passing")));
    yield* TestClock.adjust("3 seconds");
    yield* tick;
    assert.equal(wakes(world.sent).length, 1);
  }),
);

it.effect(
  "checks that return to an earlier state wake the Commander again, under a new command",
  () =>
    Effect.gen(function* () {
      const world = makeWorld();
      const { handle, tick } = world.reactor();
      // Each sync has its own time, as the server records it.
      let sync = 0;
      const synced = (checks: string) => {
        const thread = prThread("t1", checks);
        const snapshot = thread.pullRequests[0]!.snapshot as { syncedAt?: string };
        snapshot.syncedAt = `2026-12-24T10:00:0${++sync}.000Z`;
        return prEvent(thread);
      };
      yield* handle(synced("pending"));
      yield* TestClock.adjust("5 seconds");
      yield* tick;
      for (const checks of ["passing", "pending", "passing"]) {
        yield* handle(synced(checks));
        yield* TestClock.adjust("3 seconds");
        yield* tick;
      }
      const ids = wakes(world.sent).map((command) => command.commandId);
      assert.lengthOf(ids, 3);
      assert.lengthOf(new Set(ids), 3);
    }),
);

it.effect("a restart keeps the last state told and replays nothing", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    const first = world.reactor();
    yield* first.handle(prEvent(prThread("t1", "pending")));
    yield* first.handle(prEvent(prThread("t1", "passing")));
    yield* TestClock.adjust("3 seconds");
    yield* first.tick;
    assert.equal(wakes(world.sent).length, 1);

    // A new process with the same ledger: the same state arrives again and wakes nothing.
    const second = world.reactor();
    yield* second.handle(prEvent(prThread("t1", "passing")));
    yield* TestClock.adjust("10 seconds");
    yield* second.tick;
    assert.equal(wakes(world.sent).length, 1);
  }),
);

it.effect("the first start after the upgrade does not wake for old finished threads", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    world.threads.set("old", topLevel("old", "Last week's work"));
    const { tick } = world.reactor();
    yield* TestClock.adjust("10 seconds");
    yield* tick;
    assert.deepEqual(world.sent, []);
  }),
);

it.effect("a launch with notifyOnCompletion is not woken twice for the same run", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    world.threads.set("t7", topLevel("t7", "Launched"));
    world.told.set("notify:t7", "r7");
    const { handle, tick } = world.reactor();
    yield* handle(runEvent("t7", run({ id: "r7", threadId: "t7", status: "completed" })));
    yield* TestClock.adjust("3 seconds");
    yield* tick;
    assert.deepEqual(wakes(world.sent), []);
  }),
);

it.effect("standing down holds the wake until the Commander can run again", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    world.threads.set("t1", topLevel("t1", "Fix login"));
    world.setStanding(true);
    const { handle, tick } = world.reactor();
    yield* handle(runEvent("t1", run({ id: "r1", threadId: "t1", status: "completed" })));
    yield* TestClock.adjust("3 seconds");
    yield* tick;
    assert.deepEqual(wakes(world.sent), []);
    world.setStanding(false);
    yield* TestClock.adjust("30 seconds");
    yield* tick;
    assert.equal(wakes(world.sent).length, 1);
  }),
);

it.effect(
  "a Commander whose last run failed (usage limit, sign-in) holds the wake until it runs",
  () =>
    Effect.gen(function* () {
      const world = makeWorld();
      world.threads.set("t1", topLevel("t1", "Fix login"));
      setCommanderRuns(world, [run({ id: "rf", status: "failed", ordinal: 1 })]);
      const { handle, tick } = world.reactor();
      yield* handle(runEvent("t1", run({ id: "r1", threadId: "t1", status: "completed" })));
      yield* TestClock.adjust("3 seconds");
      yield* tick;
      assert.deepEqual(wakes(world.sent), []);

      setCommanderRuns(world, [
        run({ id: "rf", status: "failed", ordinal: 1 }),
        run({ id: "rok", status: "completed", ordinal: 2 }),
      ]);
      yield* handle(runEvent(COMMANDER, run({ id: "rok", status: "completed", ordinal: 2 })));
      yield* tick;
      assert.equal(wakes(world.sent).length, 1);
    }),
);

it.effect("events during a running Commander turn wait and go out once after it ends", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    world.threads.set("t1", topLevel("t1", "Fix login"));
    world.threads.set("t2", topLevel("t2", "Add search"));
    setCommanderRuns(world, [run({ id: "rrun", status: "running" })]);
    const { handle, tick } = world.reactor();
    yield* handle(runEvent("t1", run({ id: "r1", threadId: "t1", status: "completed" })));
    yield* handle(runEvent("t2", run({ id: "r2", threadId: "t2", status: "completed" })));
    yield* TestClock.adjust("10 seconds");
    yield* tick;
    assert.deepEqual(wakes(world.sent), []);

    setCommanderRuns(world, [run({ id: "rrun", status: "completed" })]);
    yield* handle(runEvent(COMMANDER, run({ id: "rrun", status: "completed" })));
    yield* tick;
    const sent = wakes(world.sent);
    assert.equal(sent.length, 1);
    assert.include(sent[0]?.text ?? "", "Fix login");
    assert.include(sent[0]?.text ?? "", "Add search");
  }),
);

it.effect("a wake-up that fails to start retries after a minute, not in a loop", () =>
  Effect.gen(function* () {
    const world = makeWorld();
    world.threads.set("t1", topLevel("t1", "Fix login"));
    world.failNext(1);
    const { handle, tick } = world.reactor();
    yield* handle(runEvent("t1", run({ id: "r1", threadId: "t1", status: "completed" })));
    yield* TestClock.adjust("3 seconds");
    yield* tick;
    assert.equal(world.attempts(), 1);
    yield* tick;
    yield* TestClock.adjust("30 seconds");
    yield* tick;
    assert.equal(world.attempts(), 1);
    yield* TestClock.adjust("30 seconds");
    yield* tick;
    assert.equal(world.attempts(), 2);
    assert.equal(wakes(world.sent).length, 1);
  }),
);
