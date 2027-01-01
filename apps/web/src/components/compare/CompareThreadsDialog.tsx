import { scopedThreadKey, scopeThreadRef } from "@sparky/client-runtime/environment";
import type { EnvironmentThreadShell } from "@sparky/client-runtime/state/models";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import {
  COMPARE_MAX_THREADS,
  canCompareThreadCount,
  compareSearchFor,
} from "./threadCompare.logic";

/** Picks which of a group's threads to compare, when the group has more than the compare limit. */
export function CompareThreadsDialog(props: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const listed = props.threads.map((thread) => ({
    key: scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    thread,
  }));
  const [pickedKeys, setPickedKeys] = useState<ReadonlyArray<string>>(() =>
    listed.slice(0, COMPARE_MAX_THREADS).map(({ key }) => key),
  );
  const chosen = listed.filter(({ key }) => pickedKeys.includes(key));

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canCompareThreadCount(chosen.length)) return;
            void navigate({
              to: "/compare",
              search: compareSearchFor(
                chosen.map(({ thread }) => scopeThreadRef(thread.environmentId, thread.id)),
              ),
            });
            props.onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>{gt`Compare threads`}</DialogTitle>
            <DialogDescription>
              {gt`Choose two to four threads to compare side by side.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-1">
              {listed.map(({ key, thread }) => {
                const checked = pickedKeys.includes(key);
                return (
                  <label
                    key={key}
                    className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
                  >
                    <Checkbox
                      checked={checked}
                      disabled={!checked && pickedKeys.length >= COMPARE_MAX_THREADS}
                      onCheckedChange={(next) => {
                        setPickedKeys(
                          next
                            ? [...pickedKeys, key]
                            : pickedKeys.filter((pickedKey) => pickedKey !== key),
                        );
                      }}
                    />
                    <span className="truncate" dir="auto">
                      {thread.title}
                    </span>
                  </label>
                );
              })}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              {gt`Cancel`}
            </Button>
            <Button type="submit" disabled={!canCompareThreadCount(chosen.length)}>
              {gt`Compare`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
