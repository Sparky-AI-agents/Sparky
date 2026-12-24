import {
  CommandId,
  EnvironmentId,
  MessageId,
  ModelSelection,
  OrchestrationMessageContext,
  ProviderInteractionMode,
  RuntimeMode,
  ThreadId,
} from "@sparky/contracts";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import {
  makeOutboxStore,
  memoryOutboxModify,
  type OutboxModify,
  type OutboxStore,
} from "./threadTriageOutboxStore.ts";

/** A message sent while its environment was unreachable: what the turn start needs, minus attachments. */
export const QueuedThreadMessageInput = Schema.Struct({
  threadId: ThreadId,
  messageId: MessageId,
  text: Schema.String,
  context: Schema.optionalKey(OrchestrationMessageContext),
  modelSelection: Schema.optionalKey(ModelSelection),
  titleSeed: Schema.optionalKey(Schema.String),
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  dispatchMode: Schema.optionalKey(
    Schema.Literals(["auto", "queue", "steer", "restart", "start"]),
  ),
  freshContext: Schema.optionalKey(Schema.Boolean),
  createdAt: Schema.optionalKey(Schema.String),
});
export type QueuedThreadMessageInput = typeof QueuedThreadMessageInput.Type;

export const QueuedThreadMessage = Schema.Struct({
  environmentId: EnvironmentId,
  /** Sent under this id, which the server answers only once, so a resend cannot duplicate it. */
  commandId: CommandId,
  input: QueuedThreadMessageInput,
});
export type QueuedThreadMessage = typeof QueuedThreadMessage.Type;
export type QueuedThreadMessages = ReadonlyArray<QueuedThreadMessage>;

/** Messages kept on the device, in the order they were typed. */
export type ThreadMessageOutboxStoreShape = OutboxStore<QueuedThreadMessage>;

export const makeThreadMessageOutboxStore = (modify: OutboxModify) =>
  makeOutboxStore(QueuedThreadMessage, modify);

export class ThreadMessageOutboxStore extends Context.Reference<ThreadMessageOutboxStoreShape>(
  "@sparky/client-runtime/state/ThreadMessageOutboxStore",
  { defaultValue: () => makeThreadMessageOutboxStore(memoryOutboxModify()) },
) {}
