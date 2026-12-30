import { ORCHESTRATION_V2_WS_METHODS } from "@sparky/contracts";
import { createEnvironmentRpcQueryAtomFamily } from "@sparky/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

/** A page of what the agents made, newest first. The page asks for the next one by cursor. */
export const madeItems = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:orchestration:made-items",
  tag: ORCHESTRATION_V2_WS_METHODS.listMadeItems,
});
