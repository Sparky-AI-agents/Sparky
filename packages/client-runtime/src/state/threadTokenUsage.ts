import { ORCHESTRATION_V2_WS_METHODS, type ThreadId } from "@sparky/contracts";
import * as Effect from "effect/Effect";
import type { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { request } from "../rpc/client.ts";
import { createEnvironmentQueryAtomFamily } from "./runtime.ts";

/**
 * A chat's token usage, read for a surface that shows it. `revision` only keys the cache, so a
 * read made before the chat changed is not reused; the server sums the stored turns.
 */
export function createThreadTokenUsageAtoms<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  return createEnvironmentQueryAtomFamily(runtime, {
    label: "environment-data:orchestration:thread-token-usage",
    idleTtlMs: 60_000,
    execute: Effect.fn("ThreadTokenUsage.read")(function* (input: {
      readonly threadId: ThreadId;
      readonly revision: string;
    }) {
      return yield* request(ORCHESTRATION_V2_WS_METHODS.getThreadTokenUsage, {
        threadId: input.threadId,
      });
    }),
  });
}
