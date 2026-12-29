import type { SnoozePreset } from "@sparky/client-runtime/state/thread-settled";
import { create } from "zustand";

export type SnoozeChoice = Pick<SnoozePreset, "snoozedUntil" | "untilPullRequestUpdate">;
/** The same time picker serves a thread snooze and a message sent later. */
type CustomSnoozePurpose = "snooze" | "send-later";
type Request = {
  readonly purpose: CustomSnoozePurpose;
  readonly resolve: (choice: SnoozeChoice | null) => void;
};

export const useCustomSnoozeRequest = create<{ request: Request | null }>(() => ({
  request: null,
}));

export function requestCustomSnooze(
  purpose: CustomSnoozePurpose = "snooze",
): Promise<SnoozeChoice | null> {
  useCustomSnoozeRequest.getState().request?.resolve(null);
  return new Promise((resolve) =>
    useCustomSnoozeRequest.setState({ request: { purpose, resolve } }),
  );
}

export function finishCustomSnooze(choice: SnoozeChoice | null) {
  const request = useCustomSnoozeRequest.getState().request;
  useCustomSnoozeRequest.setState({ request: null });
  request?.resolve(choice);
}
