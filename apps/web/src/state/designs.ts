import { createDesignEnvironmentAtoms } from "@sparky/client-runtime/state/designs";

import { connectionAtomRuntime } from "../connection/runtime";

export const designEnvironment = createDesignEnvironmentAtoms(connectionAtomRuntime);
