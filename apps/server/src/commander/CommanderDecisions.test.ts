import { assert, it } from "@effect/vitest";
import {
  COMMANDER_THREAD_ID,
  CommandId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@sparky/contracts";
import type * as ProviderAdapter from "@sparky/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ServerSettings from "../serverSettings.ts";
import { ensureCommander } from "./CommanderUpgrade.ts";

const scratchProjectId = ProjectId.make("project:scratch");
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "test-model" };
const settings = {
  defaultModelSelection: modelSelection,
  providerInstances: {},
};

// Only metadata is read: the decision commands never open a provider session.
const adapter = {
  instanceId: modelSelection.instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for decision controls"),
} as ProviderAdapter.ProviderAdapter["Service"];

const runtime = ProviderReplayHarness.layerWithRegistry(
  { name: "commander-decisions" },
  ProviderAdapterRegistry.layerFromAdapters([adapter]),
  { databaseLayer: SqlitePersistence.layerMemory, runEffectWorker: false, settings },
);
const layer = Layer.mergeAll(
  runtime,
  SqlitePersistence.layerMemory,
  ServerSettings.layerTest(settings),
  Layer.succeed(ManagedProjectFolders.ManagedProjectFolders, {
    scratchRoot: Effect.succeedNone,
    settledScratchRoot: Effect.succeedNone,
    ensureScratchProject: Effect.succeed({ projectId: scratchProjectId }),
    isScratchProject: (projectId) => Effect.succeed(projectId === scratchProjectId),
    folderForThread: () => Effect.succeedNone,
    namedProjectsRoot: "/projects",
    createNamedProject: () => Effect.die("unused createNamedProject"),
  }),
);

const question = MessageId.make("question-merge");

/** Sends the Commander's question. `send_to_user` does not exist yet, so the row is written in place. */
const seedQuestion = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const sql = yield* SqlClient.SqlClient;
  yield* orchestrator.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make("seed-question"),
    threadId: COMMANDER_THREAD_ID,
    messageId: question,
    text: "Merge the PR?",
    attachments: [],
    dispatchMode: { type: "defer_start" },
    createdBy: "user",
    creationSource: "web",
  });
  const decision = JSON.stringify({
    buttons: ["Merge", "Not now"],
    state: { status: "open" },
  });
  yield* sql`
    UPDATE orchestration_v2_projection_messages
    SET role = 'assistant',
        payload_json = json_set(
          payload_json,
          '$.role', 'assistant',
          '$.sentToUser', json('true'),
          '$.decision', json(${decision})
        )
    WHERE message_id = ${question}
  `;
});

const press = (id: string, button: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    return yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`press-${id}`),
      threadId: COMMANDER_THREAD_ID,
      messageId: MessageId.make(`press-${id}`),
      text: button,
      attachments: [],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
      decisionAnswer: { messageId: question, button },
    });
  });

const stateOf = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  return (yield* projections.getMessagesById(COMMANDER_THREAD_ID, [question])).get(question)
    ?.decision?.state;
});

it.effect("only the first of two simultaneous presses on one decision wins", () =>
  Effect.gen(function* () {
    yield* ensureCommander();
    yield* seedQuestion;
    const results = yield* Effect.all(
      [Effect.exit(press("device-a", "Merge")), Effect.exit(press("device-b", "Merge"))],
      { concurrency: "unbounded" },
    );
    assert.deepEqual(results.map(Exit.isSuccess).sort(), [false, true]);
    assert.deepEqual(yield* stateOf, { status: "answered", button: "Merge" });
  }).pipe(Effect.provide(layer)),
);

it.effect("a press after a typed reply is refused and the decision stays outdated", () =>
  Effect.gen(function* () {
    yield* ensureCommander();
    yield* seedQuestion;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("typed-reply"),
      threadId: COMMANDER_THREAD_ID,
      messageId: MessageId.make("typed-reply"),
      text: "Not yet, wait for CI",
      attachments: [],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });
    assert.deepEqual(yield* stateOf, { status: "outdated", reason: "replied" });
    assert.isTrue(Exit.isFailure(yield* Effect.exit(press("late", "Merge"))));
    assert.deepEqual(yield* stateOf, { status: "outdated", reason: "replied" });
  }).pipe(Effect.provide(layer)),
);

it.effect("a typed reply leaves an older question open when a newer message was sent", () =>
  Effect.gen(function* () {
    yield* ensureCommander();
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sql = yield* SqlClient.SqlClient;
    const later = MessageId.make("later-note");
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("seed-later"),
      threadId: COMMANDER_THREAD_ID,
      messageId: later,
      text: "Found a bug",
      attachments: [],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });
    yield* sql`
      UPDATE orchestration_v2_projection_messages
      SET role = 'assistant', payload_json = json_set(payload_json, '$.role', 'assistant', '$.sentToUser', json('true'))
      WHERE message_id = ${later}
    `;
    yield* seedQuestion;
    yield* sql`
      UPDATE orchestration_v2_projection_messages
      SET created_at = '9999-12-31T00:00:00.000Z'
      WHERE message_id = ${later}
    `;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("typed-unrelated"),
      threadId: COMMANDER_THREAD_ID,
      messageId: MessageId.make("typed-unrelated"),
      text: "What did you find?",
      attachments: [],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });
    assert.deepEqual(yield* stateOf, { status: "open" });
    assert.isTrue(Exit.isSuccess(yield* Effect.exit(press("still-open", "Merge"))));
  }).pipe(Effect.provide(layer)),
);

it.effect("a press after clearing the chat is refused and the decision is withdrawn", () =>
  Effect.gen(function* () {
    yield* ensureCommander();
    yield* seedQuestion;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.commander-chat.clear",
      commandId: CommandId.make("clear-chat"),
      threadId: COMMANDER_THREAD_ID,
    });
    assert.deepEqual(yield* stateOf, { status: "outdated", reason: "withdrawn" });
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const thread = yield* projections.getThread(COMMANDER_THREAD_ID);
    assert.isDefined(thread.commanderChat?.clearedAt);
    assert.isTrue(Exit.isFailure(yield* Effect.exit(press("late", "Merge"))));
  }).pipe(Effect.provide(layer)),
);

const sendCommand = (id: string, buttons?: ReadonlyArray<string>) => ({
  type: "commander.message.send" as const,
  commandId: CommandId.make(`send-${id}`),
  threadId: COMMANDER_THREAD_ID,
  messageId: MessageId.make(id),
  text: "Merge the PR?",
  attachments: [],
  ...(buttons === undefined ? {} : { buttons }),
  withdraw: [],
});

it.effect("a sent message carries its buttons, and a retry of the same send adds nothing", () =>
  Effect.gen(function* () {
    yield* ensureCommander();
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* orchestrator.dispatch(sendCommand("sent-once", ["Merge", "Not now"]));
    // The retry resends the same command: same command id, so the receipt answers it.
    yield* orchestrator.dispatch({
      ...sendCommand("sent-once", ["Merge", "Not now"]),
      messageId: MessageId.make("sent-retry"),
    });
    const found = yield* projections.getMessagesById(COMMANDER_THREAD_ID, [
      MessageId.make("sent-once"),
      MessageId.make("sent-retry"),
    ]);
    const once = found.get(MessageId.make("sent-once"));
    assert.isTrue(once?.sentToUser === true);
    assert.deepEqual(once?.decision, { buttons: ["Merge", "Not now"], state: { status: "open" } });
    assert.isUndefined(found.get(MessageId.make("sent-retry")));
  }).pipe(Effect.provide(layer)),
);

it.effect("withdraw marks the named message's open buttons no longer needed", () =>
  Effect.gen(function* () {
    yield* ensureCommander();
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* orchestrator.dispatch(sendCommand("to-withdraw", ["Merge"]));
    yield* orchestrator.dispatch({
      ...sendCommand("withdraw-only"),
      text: "",
      withdraw: [MessageId.make("to-withdraw")],
    });
    const found = yield* projections.getMessagesById(COMMANDER_THREAD_ID, [
      MessageId.make("to-withdraw"),
    ]);
    assert.deepEqual(found.get(MessageId.make("to-withdraw"))?.decision?.state, {
      status: "outdated",
      reason: "withdrawn",
    });
  }).pipe(Effect.provide(layer)),
);
