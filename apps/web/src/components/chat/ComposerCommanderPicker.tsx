import type { CommanderId, EnvironmentId } from "@sparky/contracts";
import { findCommander } from "@sparky/shared/commanders";
import { useGT } from "gt-react";
import { CheckIcon, UserRoundIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { commandersForProject } from "../../commanderSettings";
import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { cn } from "~/lib/utils";
import { CommanderAvatar } from "../CommanderAvatar";
import { Menu, MenuPopup, MenuTrigger } from "../ui/menu";
import { ComposerControl, ComposerControlIcon, type ComposerControlSize } from "./ComposerControl";
import { useComposerMenuProps } from "./composerEventScope";
import { useComposerMenuState } from "./useComposerMenuState";

const NO_COMMANDER = "";

/** Picks the Commander a draft thread starts as. Clearing it starts a plain thread. */
export function ComposerCommanderPicker(props: {
  environmentId: EnvironmentId;
  draftId: DraftId;
  size: ComposerControlSize;
}) {
  const gt = useGT();
  const composerFloatingLayerProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState();
  const projectId = useComposerDraftStore(
    (store) => store.getDraftThread(props.draftId)?.projectId ?? null,
  );
  const commanderId = useComposerDraftStore(
    (store) => store.getDraftThread(props.draftId)?.commanderId ?? null,
  );
  const setDraftThreadContext = useComposerDraftStore((store) => store.setDraftThreadContext);
  const settings = useEnvironmentSettings(props.environmentId);
  const commanders = commandersForProject(settings, projectId);
  const selected = commanderId === null ? null : (findCommander(commanders, commanderId) ?? null);

  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger
        render={
          <ComposerControl
            size={props.size}
            aria-label={
              selected
                ? gt`Commander: ${{ name: selected.name }}`
                : gt`Start the thread as a Commander`
            }
          />
        }
      >
        {selected ? (
          <CommanderAvatar picture={selected.picture} name={selected.name} size={16} />
        ) : (
          <ComposerControlIcon icon={UserRoundIcon} size={props.size} />
        )}
        <span data-composer-control-label>{selected ? selected.name : gt`Commander`}</span>
      </MenuTrigger>
      <MenuPopup align="start" {...composerFloatingLayerProps}>
        <MenuPrimitive.RadioGroup
          aria-label={gt`Commander`}
          value={commanderId ?? NO_COMMANDER}
          onValueChange={(value: string) => {
            const next = value === NO_COMMANDER ? null : (value as CommanderId);
            if (next !== commanderId) {
              setDraftThreadContext(props.draftId, { commanderId: next });
            }
          }}
          className="grid w-72 gap-0.5 p-0.5"
        >
          <CommanderOption value={NO_COMMANDER} label={gt`No Commander`} checked={!selected}>
            <span className="text-muted-foreground text-sm">{gt`No Commander`}</span>
          </CommanderOption>
          {commanders.map((commander) => (
            <CommanderOption
              key={commander.id}
              value={commander.id}
              label={commander.name}
              checked={selected?.id === commander.id}
            >
              <CommanderAvatar picture={commander.picture} name={commander.name} size={20} />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="truncate font-medium text-foreground text-sm">
                  {commander.name}
                </span>
                <span className="truncate text-muted-foreground text-xs leading-4">
                  {commander.role}
                </span>
              </span>
            </CommanderOption>
          ))}
        </MenuPrimitive.RadioGroup>
      </MenuPopup>
    </Menu>
  );
}

function CommanderOption(props: {
  value: string;
  label: string;
  checked: boolean;
  children: ReactNode;
}) {
  return (
    <MenuPrimitive.RadioItem
      value={props.value}
      label={props.label}
      aria-label={props.label}
      closeOnClick
      className="group/commander flex min-w-0 cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-start outline-none data-highlighted:bg-accent"
    >
      {props.children}
      <CheckIcon
        aria-hidden="true"
        className={cn("size-4 shrink-0 text-foreground", !props.checked && "opacity-0")}
      />
    </MenuPrimitive.RadioItem>
  );
}
