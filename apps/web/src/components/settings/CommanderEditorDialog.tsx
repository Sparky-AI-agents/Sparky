import {
  COMMANDER_INSTRUCTIONS_MAX_LENGTH,
  COMMANDER_NAME_MAX_LENGTH,
  COMMANDER_PICTURES,
  COMMANDER_ROLE_MAX_LENGTH,
  Commander,
  CommanderId,
  type CommanderPicture,
} from "@sparky/contracts";
import { LEAD_COMMANDER_ID } from "@sparky/shared/commanders";
import { T, useGT } from "gt-react";
import * as Schema from "effect/Schema";
import { useId, useState } from "react";

import { cn } from "~/lib/utils";
import { CommanderAvatar } from "../CommanderAvatar";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";

const isCommanderId = Schema.is(CommanderId);

/** A Commander id from a name: lowercase words joined by dashes. */
export function commanderIdFromName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/, "");
}

/**
 * Creates or edits one Commander in the scope the panel is showing. `initial` is the entry being
 * edited (a built-in's copy when overriding one), or null for a new Commander.
 */
export function CommanderEditorDialog(props: {
  readonly open: boolean;
  readonly initial: Commander | null;
  /** Ids a new Commander may not reuse: every Commander the scope already offers. */
  readonly takenIds: ReadonlySet<string>;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: (commander: Commander) => void;
}) {
  const gt = useGT();
  const formId = useId();
  const { initial } = props;
  const [name, setName] = useState(initial?.name ?? "");
  const [role, setRole] = useState(initial?.role ?? "");
  const [picture, setPicture] = useState<CommanderPicture>(initial?.picture ?? "planner");
  const [instructions, setInstructions] = useState(initial?.instructions ?? "");
  const [readOnly, setReadOnly] = useState(initial?.readOnly ?? false);
  const [error, setError] = useState<string | null>(null);
  const isLead = initial?.id === LEAD_COMMANDER_ID;

  const save = () => {
    const trimmedName = name.trim();
    const trimmedRole = role.trim();
    const trimmedInstructions = instructions.trim();
    const id = initial?.id ?? commanderIdFromName(trimmedName);
    if (trimmedName.length === 0 || trimmedName.length > COMMANDER_NAME_MAX_LENGTH) {
      setError(
        gt`Give the Commander a name of up to ${{ max: COMMANDER_NAME_MAX_LENGTH }} characters.`,
      );
      return;
    }
    if (trimmedRole.length === 0 || trimmedRole.length > COMMANDER_ROLE_MAX_LENGTH) {
      setError(gt`Describe the role in up to ${{ max: COMMANDER_ROLE_MAX_LENGTH }} characters.`);
      return;
    }
    if (
      trimmedInstructions.length === 0 ||
      trimmedInstructions.length > COMMANDER_INSTRUCTIONS_MAX_LENGTH
    ) {
      setError(
        gt`Write the instructions in up to ${{ max: COMMANDER_INSTRUCTIONS_MAX_LENGTH }} characters.`,
      );
      return;
    }
    if (!isCommanderId(id)) {
      setError(gt`Use a name with at least one letter or digit.`);
      return;
    }
    if (initial === null && props.takenIds.has(id)) {
      setError(gt`A Commander with this name already exists. Pick another name.`);
      return;
    }
    props.onSave({
      id,
      name: trimmedName,
      role: trimmedRole,
      picture,
      instructions: trimmedInstructions,
      readOnly: isLead || readOnly,
    });
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {initial === null ? <T>New Commander</T> : <T>Edit Commander</T>}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form
            id={formId}
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor={`${formId}-name`}>
                <T>Name</T>
              </Label>
              <Input
                id={`${formId}-name`}
                value={name}
                maxLength={COMMANDER_NAME_MAX_LENGTH}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${formId}-role`}>
                <T>Role</T>
              </Label>
              <Input
                id={`${formId}-role`}
                value={role}
                maxLength={COMMANDER_ROLE_MAX_LENGTH}
                onChange={(event) => setRole(event.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>
                <T>Picture</T>
              </Label>
              <div role="radiogroup" aria-label={gt`Picture`} className="grid grid-cols-8 gap-1.5">
                {COMMANDER_PICTURES.map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={picture === option}
                    aria-label={option}
                    onClick={() => setPicture(option)}
                    className={cn(
                      "grid place-items-center rounded-md p-1 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      picture === option && "bg-accent ring-1 ring-inset ring-ring",
                    )}
                  >
                    <CommanderAvatar picture={option} name={option} size={32} />
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={`${formId}-instructions`}>
                <T>Instructions</T>
              </Label>
              <Textarea
                id={`${formId}-instructions`}
                value={instructions}
                maxLength={COMMANDER_INSTRUCTIONS_MAX_LENGTH}
                rows={6}
                onChange={(event) => setInstructions(event.target.value)}
              />
            </div>
            <div className="flex items-start justify-between gap-4">
              <div className="grid gap-0.5">
                <Label htmlFor={`${formId}-read-only`}>
                  <T>Read-only</T>
                </Label>
                <p className="text-muted-foreground text-xs">
                  <T>
                    Plans and delegates only. Its own edit and shell tools are denied on Claude;
                    other providers are asked to follow it.
                  </T>
                </p>
              </div>
              <Switch
                id={`${formId}-read-only`}
                checked={isLead || readOnly}
                disabled={isLead}
                onCheckedChange={(checked) => setReadOnly(checked)}
              />
            </div>
            {error ? (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            ) : null}
          </form>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form={formId}>
            <T>Save</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
