import { COMMANDER_THREAD_ID, OrchestratorMcpFailure } from "@sparky/contracts";
import * as Effect from "effect/Effect";

import { sendCommanderMessage } from "../../../commander/commanderSend.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { MessageToolkit } from "./tools.ts";

const refuseCommander = Effect.fn("MessageToolkit.refuseCommander")(function* () {
  const context = yield* McpInvocationContext.McpInvocationContext;
  if (context.thread?.threadId === COMMANDER_THREAD_ID) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "The Commander sends with commander_send, not send_to_user.",
    });
  }
  return context;
});

const handlers = {
  send_to_user: McpToolAccess.actsAsCaller((input) =>
    refuseCommander().pipe(
      Effect.as({
        sentMessage: input.message,
        message: "Shown to the user. Don't repeat it.",
      }),
    ),
  ),
  commander_send: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const context = yield* McpInvocationContext.McpInvocationContext;
      if (context.thread?.threadId !== COMMANDER_THREAD_ID) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Only the Commander can send with commander_send.",
        });
      }
      return yield* sendCommanderMessage(input, context.requestNamespace);
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof MessageToolkit.tools>;

export const layer = McpToolAccess.toLayer(MessageToolkit, handlers);
