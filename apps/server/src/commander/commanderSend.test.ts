import { assert, it } from "@effect/vitest";
import { COMMANDER_THREAD_ID } from "@sparky/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as DocumentText from "../provider/DocumentText.ts";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { sendCommanderMessage } from "./commanderSend.ts";

/** Two identical sends, as "Done." twice, each reach the thread: a second call is not a retry. */
it.effect("two identical commander_send calls both dispatch their own message", () => {
  const dispatched: Array<{
    readonly commandId: string;
    readonly messageId: string;
    readonly text: string;
  }> = [];
  const threadManagement = {
    dispatch: (command: {
      readonly commandId: string;
      readonly messageId: string;
      readonly text: string;
      readonly threadId: string;
    }) =>
      Effect.sync(() => {
        assert.equal(command.threadId, COMMANDER_THREAD_ID);
        dispatched.push({
          commandId: command.commandId,
          messageId: command.messageId,
          text: command.text,
        });
      }),
  } as unknown as ThreadManagementService.ThreadManagementServiceShape;

  return Effect.gen(function* () {
    yield* sendCommanderMessage({ message: "Done." });
    yield* sendCommanderMessage({ message: "Done." });
    assert.equal(dispatched.length, 2);
    assert.notEqual(dispatched[0]?.commandId, dispatched[1]?.commandId);
    assert.notEqual(dispatched[0]?.messageId, dispatched[1]?.messageId);
    assert.deepEqual(
      dispatched.map((item) => item.text),
      ["Done.", "Done."],
    );
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.succeed(ThreadManagementService.ThreadManagementService, threadManagement),
        // Media paths are not used here; the send reads these only to copy attachments.
        Layer.succeed(FileSystem.FileSystem, {} as never),
        Layer.succeed(ServerConfig.ServerConfig, {} as never),
        Layer.succeed(DocumentText.DocumentText, {} as never),
        SqlitePersistence.layerMemory,
        NodeCrypto.layer,
      ),
    ),
  );
});

/** The approval a button grants goes with the message, so the user can see what it covers. */
it.effect("a send that names an approving button carries it on the dispatched message", () => {
  const dispatched: Array<{ readonly approves?: unknown }> = [];
  const threadManagement = {
    dispatch: (command: { readonly approves?: unknown }) =>
      Effect.sync(() => {
        dispatched.push({ approves: command.approves });
      }),
  } as unknown as ThreadManagementService.ThreadManagementServiceShape;
  const approves = {
    button: "Merge",
    actions: [
      {
        kind: "pull_request_merge" as const,
        target: "https://github.com/acme/app/pull/7",
        headSha: "abc123",
      },
    ],
  };
  return Effect.gen(function* () {
    yield* sendCommanderMessage({
      message: "Merge PR 7?",
      buttons: ["Merge", "Not now"],
      approves,
    });
    assert.deepEqual(dispatched[0]?.approves, approves);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.succeed(ThreadManagementService.ThreadManagementService, threadManagement),
        Layer.succeed(FileSystem.FileSystem, {} as never),
        Layer.succeed(ServerConfig.ServerConfig, {} as never),
        Layer.succeed(DocumentText.DocumentText, {} as never),
        SqlitePersistence.layerMemory,
        NodeCrypto.layer,
      ),
    ),
  );
});
