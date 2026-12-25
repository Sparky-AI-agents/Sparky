import { WS_METHODS } from "@sparky/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createDesignEnvironmentAtoms<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, ER>,
) {
  return {
    list: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:designs:list",
      tag: WS_METHODS.designsSubscribe,
    }),
    design: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:designs:design",
      tag: WS_METHODS.designsGet,
    }),
    source: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:designs:source",
      tag: WS_METHODS.designsGetSource,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:delete",
      tag: WS_METHODS.designsDelete,
    }),
    duplicateVariation: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:duplicate-variation",
      tag: WS_METHODS.designsDuplicateVariation,
    }),
    deleteVariation: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:delete-variation",
      tag: WS_METHODS.designsDeleteVariation,
    }),
    addComment: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:add-comment",
      tag: WS_METHODS.designsAddComment,
    }),
    setCommentResolved: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:designs:set-comment-resolved",
      tag: WS_METHODS.designsSetCommentResolved,
    }),
  };
}
