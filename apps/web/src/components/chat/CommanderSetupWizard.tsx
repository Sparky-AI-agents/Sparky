import {
  COMMANDER_NAME_MAX_LENGTH,
  COMMANDER_PICTURES,
  type CommanderPicture,
} from "@sparky/contracts";
import { BUILTIN_COMMANDERS } from "@sparky/shared/commanders";
import { useGT } from "gt-react";

import { cn } from "~/lib/utils";
import { CommanderAvatar } from "../CommanderAvatar";
import { Button } from "../ui/button";
import {
  type CommanderSetupError,
  type CommanderSetupLine,
  type CommanderSetupState,
} from "./commanderSetup.logic";

/** The setup card above the composer. It only renders; the composer owns its state and input. */
export function CommanderSetupWizard(props: {
  readonly state: CommanderSetupState;
  readonly isDraft: boolean;
  readonly onAnswer: (text: string) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const { state } = props;

  const errorText = (error: CommanderSetupError): string => {
    switch (error) {
      case "empty":
        return gt`Type a name for the Commander first.`;
      case "too-long":
        return gt`Keep the name to ${{ max: COMMANDER_NAME_MAX_LENGTH }} characters or fewer.`;
      case "no-letters":
        return gt`Use a name with at least one letter or digit.`;
      case "taken":
        return gt`A Commander with this name already exists. Pick another name.`;
      case "bad-number":
        return gt`Type a number from 1 to ${{ max: COMMANDER_PICTURES.length }}.`;
    }
  };

  const lineText = (line: CommanderSetupLine): string | null => {
    if (line.kind === "answer") return line.text;
    if (line.kind === "error") return errorText(line.error);
    if (line.step === "name") return gt`What should we call your Commander?`;
    return gt`Pick a picture: type its number.`;
  };

  return (
    <section
      aria-label={gt`New Commander`}
      data-commander-setup={state.step}
      className="mb-2 grid gap-2 rounded-2xl border border-border bg-card px-4 py-3 text-sm shadow-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground">{gt`New Commander`}</span>
        {state.step === "done" ? null : (
          <Button size="xs" variant="ghost" onClick={props.onCancel}>
            {gt`Cancel`}
          </Button>
        )}
      </div>

      <div aria-live="polite" className="grid gap-1.5">
        {state.transcript.map((line) => {
          const text = lineText(line);
          if (text === null) return null;
          if (line.kind === "answer") {
            return (
              <div key={line.id} className="justify-self-end rounded-2xl bg-accent px-3 py-1.5">
                {text}
              </div>
            );
          }
          return (
            <div
              key={line.id}
              className={cn(
                "max-w-[85%] rounded-2xl px-3 py-1.5",
                line.kind === "error" ? "text-destructive text-xs" : "bg-muted text-foreground",
              )}
            >
              {text}
            </div>
          );
        })}
      </div>

      {state.step === "picture" ? (
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
          {COMMANDER_PICTURES.map((picture, index) => (
            <PictureChoice
              key={picture}
              picture={picture}
              number={index + 1}
              onPick={() => props.onAnswer(String(index + 1))}
            />
          ))}
        </div>
      ) : null}

      {state.step === "done" ? (
        <div className="flex items-center gap-3">
          <CommanderAvatar
            picture={state.commander.picture}
            name={state.commander.name}
            size={56}
          />
          <div className="grid min-w-0 gap-0.5">
            <span className="font-medium text-foreground">
              {gt`Commander ${{ name: state.commander.name }} is ready`}
            </span>
            <span className="text-muted-foreground text-xs">
              {props.isDraft
                ? gt`New threads from this composer will start as ${{ name: state.commander.name }}.`
                : gt`A Commander is chosen when a thread starts. Start a new thread to use ${{ name: state.commander.name }}.`}
            </span>
          </div>
          <Button className="ms-auto" size="xs" variant="outline" onClick={props.onCancel}>
            {gt`Done`}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function PictureChoice(props: {
  readonly picture: CommanderPicture;
  readonly number: number;
  readonly onPick: () => void;
}) {
  const label = BUILTIN_COMMANDERS.find((commander) => commander.picture === props.picture)?.name;
  return (
    <button
      type="button"
      aria-label={`${props.number} ${label ?? props.picture}`}
      onClick={props.onPick}
      className="grid min-w-0 justify-items-center gap-1 rounded-lg p-1.5 text-center text-xs hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
    >
      <span className="relative">
        <CommanderAvatar picture={props.picture} name={label ?? props.picture} size={40} />
        <span className="absolute -end-1 -top-1 flex size-4 items-center justify-center rounded-full bg-foreground text-3xs font-medium text-background">
          {props.number}
        </span>
      </span>
      <span className="line-clamp-2 w-full break-words text-center text-[11px] leading-tight text-muted-foreground">
        {label}
      </span>
    </button>
  );
}
