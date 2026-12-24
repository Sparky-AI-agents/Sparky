import {
  COMMANDER_THREAD_GROUP,
  COMMANDER_THREAD_ID,
  type ThreadGroup,
  type ThreadId,
} from "@sparky/contracts";

export interface ThreadGroupCall {
  readonly action: "group" | "ungroup";
  /** The thread the caller is, when an agent calls. Outside clients have none. */
  readonly callerThreadId: ThreadId | undefined;
  readonly labsOn: boolean;
  readonly group: ThreadGroup | undefined;
  /** The group the target thread is in now. */
  readonly current: ThreadGroup | null;
}

/**
 * With Labs → Thread groups off, only the Commander may group a thread, and only into its own
 * group. Returns why the call is refused, or undefined when it may go on.
 */
export const threadGroupRefusal = (call: ThreadGroupCall): string | undefined => {
  if (call.labsOn) return undefined;
  if (call.callerThreadId !== COMMANDER_THREAD_ID) {
    return "Thread groups is off on this machine. The user can turn it on in its Settings → Labs.";
  }
  if (call.action === "group" && call.group?.id !== COMMANDER_THREAD_GROUP.id) {
    return "With Thread groups off, the Commander can only add threads to its own group.";
  }
  if (call.current !== null && call.current.id !== COMMANDER_THREAD_GROUP.id) {
    return "With Thread groups off, the Commander can only take threads out of its own group.";
  }
  return undefined;
};
