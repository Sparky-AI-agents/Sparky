import { thrownErrorMessage } from "@sparky/client-runtime/errors";
import { squashAtomCommandFailure } from "@sparky/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@sparky/contracts";
import { useGT, useMessages } from "gt-react";
import { Trash2Icon } from "lucide-react";
import { useState } from "react";
import { create } from "zustand";

import { randomUUID } from "../lib/utils";
import { useThreadShell } from "../state/entities";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { DialogWindow } from "./DialogWindow";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { toastManager } from "./ui/toast";

const useRequest = create<{ request: { threadRef: ScopedThreadRef; key: string } | null }>(() => ({
  request: null,
}));

export function openCommanderNotesDialog(threadRef: ScopedThreadRef) {
  useRequest.setState({ request: { threadRef, key: randomUUID() } });
}

export function CommanderNotesDialogHost() {
  const request = useRequest((s) => s.request);
  if (!request) return null;
  const close = () => {
    if (useRequest.getState().request === request) useRequest.setState({ request: null });
  };
  return (
    <DialogWindow key={request.key} onWindowClosed={close}>
      <CommanderNotesDialog threadRef={request.threadRef} close={close} />
    </DialogWindow>
  );
}

function CommanderNotesDialog({
  threadRef,
  close,
}: {
  threadRef: ScopedThreadRef;
  close: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const thread = useThreadShell(threadRef);
  const setNotes = useOrchestrationCommand(threadEnvironment.setCommanderNotes, {
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const notes = thread?.commanderNotes ?? [];

  const remove = async (id: string) => {
    if (busy) return;
    setBusy(true);
    const result = await setNotes({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        notes: notes.filter((note) => note.id !== id),
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not delete the note`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          gt`Check the connection and try again.`,
      });
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Commander notes`}</DialogTitle>
          <DialogDescription>
            {gt`The Commander reads these on every turn of this thread. Delete one to make it forget.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {notes.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {gt`No notes yet. Ask the Commander to remember something.`}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {notes.map((note) => (
                <li key={note.id} className="flex items-start gap-2 rounded-md border px-3 py-2">
                  <span className="min-w-0 flex-1 text-sm break-words whitespace-pre-wrap">
                    {note.text}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={gt`Delete note`}
                    disabled={busy}
                    onClick={() => void remove(note.id)}
                  >
                    <Trash2Icon aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button onClick={close}>{gt`Done`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
