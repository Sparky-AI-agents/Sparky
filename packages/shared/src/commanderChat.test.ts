import {
  COMMANDER_THREAD_ID,
  type CommanderHome,
  EnvironmentId,
  OrchestrationV2ConversationMessage,
  OrchestrationV2TurnItem,
} from "@sparky/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  type CommanderCandidate,
  CommanderSendInput,
  isCommanderChatItem,
  isCommanderChatMessage,
  resolveCommanderHome,
  resolveCommanderPresence,
} from "./commanderChat.ts";

const decodeItem = Schema.decodeUnknownSync(OrchestrationV2TurnItem);
const decodeMessage = Schema.decodeUnknownSync(OrchestrationV2ConversationMessage);

const at = DateTime.makeUnsafe("2026-12-23T10:00:00.000Z");
const before = "2026-12-23T09:00:00.000Z";
const after = "2026-12-23T11:00:00.000Z";

const item = (fields: object): OrchestrationV2TurnItem =>
  decodeItem({
    id: "item",
    threadId: COMMANDER_THREAD_ID,
    runId: "run",
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "completed",
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
    messageId: "message",
    text: "text",
    streaming: false,
    ...fields,
  });
const typed = {
  type: "user_message",
  createdBy: "user",
  creationSource: "web",
  inputIntent: "turn_start",
  attachments: [],
};

const message = (fields: object): OrchestrationV2ConversationMessage =>
  decodeMessage({
    createdBy: "agent",
    creationSource: "provider",
    id: "message",
    threadId: COMMANDER_THREAD_ID,
    runId: "run",
    nodeId: null,
    role: "assistant",
    text: "text",
    attachments: [],
    streaming: false,
    createdAt: at,
    updatedAt: at,
    ...fields,
  });

describe("what a client may see of the Commander's chat", () => {
  it.each([
    ["the user's message", typed, true],
    ["a sent message", { type: "assistant_message", sentToUser: true }, true],
    ["its own text", { type: "assistant_message" }, false],
    ["reasoning", { type: "reasoning" }, false],
    ["a tool call", { type: "dynamic_tool", toolName: "sparky.send_to_user", input: {} }, false],
    ["a wake-up", { ...typed, createdBy: "agent", creationSource: "server" }, false],
    ["a scheduled prompt", { ...typed, scheduledTaskId: "task" }, false],
  ])("%s: %j", (_name, fields, visible) => {
    expect(isCommanderChatItem(item(fields), undefined)).toBe(visible);
  });

  it("hides unsent text, wake-ups and everything before a clear in message records", () => {
    const sent = message({ sentToUser: true });
    expect(isCommanderChatMessage(sent, undefined)).toBe(true);
    expect(isCommanderChatMessage(sent, before)).toBe(true);
    expect(isCommanderChatMessage(sent, after)).toBe(false);
    expect(isCommanderChatItem(item(typed), after)).toBe(false);
    expect(isCommanderChatMessage(message({}), undefined)).toBe(false);
    expect(isCommanderChatMessage(message({ role: "user" }), undefined)).toBe(false);
  });
});

describe("CommanderSendInput", () => {
  const accepts = Schema.is(CommanderSendInput);
  it.each([
    [{ message: "Done." }, true],
    [{ media: ["C:/shot.png"] }, true],
    [{ withdraw: ["message"] }, true],
    [{ message: "Merge it?", buttons: ["Merge", "Not now"] }, true],
    [{ message: "Merge it?", buttons: ["Merge", "Merge"] }, false],
    [{ media: ["C:/shot.png"], buttons: ["Merge"] }, false],
    [{}, false],
  ])("%j: %s", (input, valid) => {
    expect(accepts(input)).toBe(valid);
  });
});

describe("resolveCommanderPresence", () => {
  const idle = { status: "completed", activityRunStatus: null } as const;
  const provider = {
    enabled: true,
    installed: true,
    supportsSparkyTools: true,
    auth: { status: "authenticated" },
  } as const;

  it("swarms without typing while only a worker it started runs", () => {
    const running = { status: "running", activityRunStatus: "running" } as const;
    const presence = (threads: Parameters<typeof resolveCommanderPresence>[0]["threads"]) =>
      resolveCommanderPresence({ commander: idle, threads, provider });
    expect(presence([{ ...running, startedByCommander: true }])).toEqual({
      typing: false,
      swarming: true,
      notice: null,
    });
    expect(presence([running, { ...idle, startedByCommander: true }]).swarming).toBe(false);
  });

  it.each([
    [
      { status: "failed", lastErrorClass: "usage_limit", usageLimitResetAt: after } as const,
      provider,
      { kind: "usage_limit", resetAt: after },
    ],
    [idle, { ...provider, auth: { status: "unauthenticated" } as const }, { kind: "signed_out" }],
    [idle, null, { kind: "provider_unavailable", message: null }],
    [
      idle,
      { ...provider, supportsSparkyTools: false },
      { kind: "provider_unavailable", message: null },
    ],
    [
      { status: "failed", lastError: "Crashed" } as const,
      provider,
      { kind: "failed", message: "Crashed" },
    ],
    [idle, undefined, null],
    [idle, provider, null],
  ])("says why it cannot run: %j, %j", (commander, on, notice) => {
    expect(resolveCommanderPresence({ commander, threads: [], provider: on }).notice).toEqual(
      notice,
    );
  });
});

describe("resolveCommanderHome", () => {
  const laptop = EnvironmentId.make("laptop");
  const server = EnvironmentId.make("server");
  const candidate = (
    environmentId: EnvironmentId,
    fields: Partial<CommanderCandidate> = {},
  ): CommanderCandidate => ({
    environmentId,
    home: null,
    createdAt: before,
    usedAt: null,
    ...fields,
  });
  const home = (environmentId: EnvironmentId, chosenAt: string): CommanderHome => ({
    environmentId,
    label: environmentId,
    chosenAt,
  });
  const pick = (candidates: ReadonlyArray<CommanderCandidate>, primary: EnvironmentId | null) =>
    resolveCommanderHome(candidates, primary)?.environmentId;

  it("keeps the chat the user already has when an older, unused environment connects", () => {
    expect(
      pick([candidate(server), candidate(laptop, { createdAt: after, usedAt: after })], server),
    ).toBe(laptop);
  });

  it("falls back to the primary environment when no Commander was used", () => {
    expect(pick([candidate(server), candidate(laptop)], laptop)).toBe(laptop);
  });

  it("follows the latest choice, even to an environment this client does not know", () => {
    const candidates = [
      candidate(laptop, { usedAt: after, home: home(laptop, before) }),
      candidate(server, { home: home(server, after) }),
    ];
    expect(pick(candidates, laptop)).toBe(server);
    expect(pick([candidate(laptop, { usedAt: after, home: home(server, after) })], laptop)).toBe(
      server,
    );
  });
});
