import { thrownErrorMessage } from "@sparky/client-runtime/errors";
import type { DesktopUpdateChannel, DesktopUpdateState } from "@sparky/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { channelSwitchLabel } from "../desktopUpdate.logic";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";

type SwitchPhase =
  | { readonly status: "confirm" }
  | { readonly status: "switching" }
  | { readonly status: "switched"; readonly state: DesktopUpdateState }
  | { readonly status: "failed"; readonly message: string };

/** Asks the desktop to move this app to `channel`, then shows what the desktop reported. */
export function UpdateTrackSwitchDialog({
  channel,
  onClose,
}: {
  readonly channel: DesktopUpdateChannel;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [phase, setPhase] = useState<SwitchPhase>({ status: "confirm" });
  const label = channelSwitchLabel(channel, m);

  const run = async () => {
    const bridge = window.desktopBridge;
    if (!bridge) return;
    setPhase({ status: "switching" });
    try {
      const state = await bridge.setUpdateChannel(channel);
      setPhase({ status: "switched", state });
    } catch (error) {
      setPhase({
        status: "failed",
        message:
          error instanceof Error
            ? (thrownErrorMessage(error, m) ?? error.message)
            : gt`The update track did not change.`,
      });
    }
  };

  const busy = phase.status === "switching";
  const finished = phase.status === "switched" || phase.status === "failed";

  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {finished ? (
              <T>
                Switched to <Var>{label}</Var>
              </T>
            ) : (
              <T>
                Switch to <Var>{label}</Var>?
              </T>
            )}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {phase.status === "confirm" ? (
              gt`This app will follow the ${label} track for updates.`
            ) : phase.status === "switching" ? (
              gt`Switching…`
            ) : phase.status === "switched" ? (
              (phase.state.message ?? gt`The update track changed.`)
            ) : (
              phase.message
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          {finished ? (
            <Button onClick={onClose}>
              <T>Close</T>
            </Button>
          ) : (
            <>
              <AlertDialogClose render={<Button variant="outline" disabled={busy} />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button disabled={busy || !window.desktopBridge} onClick={() => void run()}>
                {busy ? gt`Switching…` : gt`Switch to ${label}`}
              </Button>
            </>
          )}
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
