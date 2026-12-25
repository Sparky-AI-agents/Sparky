import type { EnvironmentThreadShell } from "@sparky/client-runtime/state/shell";
import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@sparky/contracts";
import { useGT } from "gt-react";
import { useState, type ReactNode } from "react";

import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";

import { ThreadLinkPicker } from "./ThreadLinkPicker";
import { Button } from "./ui/button";
import { Dialog, DialogPopup, DialogTitle } from "./ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";

/** A button that opens a searchable thread list, for one project or across environments. */
export function ThreadPickerButton(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId?: ProjectId;
  readonly label: ReactNode;
  readonly disabled: boolean;
  readonly isLinked: (thread: EnvironmentThreadShell) => boolean;
  readonly onSelect: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [environmentId, setEnvironmentId] = useState(props.environmentId);
  const connectedIds = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const choices =
    props.projectId === undefined
      ? environments.filter((entry) => connectedIds.includes(entry.environmentId))
      : [];
  return (
    <>
      <Button size="xs" variant="outline" disabled={props.disabled} onClick={() => setOpen(true)}>
        {props.label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="max-w-md" showCloseButton={false}>
          <DialogTitle className="sr-only">{props.label}</DialogTitle>
          {choices.length > 1 ? (
            <div className="p-2">
              <Select
                value={environmentId}
                onValueChange={(next) => {
                  if (next !== null) setEnvironmentId(next);
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Environment`}>
                  <SelectValue>
                    {choices.find((entry) => entry.environmentId === environmentId)?.label}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {choices.map((entry) => (
                    <SelectItem key={entry.environmentId} value={entry.environmentId}>
                      {entry.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          ) : null}
          <ThreadLinkPicker
            key={environmentId}
            environmentId={environmentId}
            {...(props.projectId === undefined ? {} : { projectId: props.projectId })}
            pending={props.disabled}
            isLinked={props.isLinked}
            onSelect={(threadId) => {
              setOpen(false);
              props.onSelect({ environmentId, threadId });
            }}
          />
        </DialogPopup>
      </Dialog>
    </>
  );
}
