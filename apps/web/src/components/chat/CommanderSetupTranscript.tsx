import { COMMANDER_PICTURES, type CommanderPicture } from "@sparky/contracts";
import { BUILTIN_COMMANDERS } from "@sparky/shared/commanders";
import { useGT, useMessages } from "gt-react";

import { CommanderAvatar } from "../CommanderAvatar";
import { Button } from "../ui/button";
import {
  type CommanderSetupLine,
  type CommanderSetupState,
  isCommanderSetupActive,
} from "./commanderSetup.logic";

const GUIDE_PICTURE: CommanderPicture = "commander";

/**
 * The /commander chat, rendered as messages in the timeline. The composer owns input; this only
 * shows the transcript and sends clicks back as the same answers a typed reply gives.
 */
export function CommanderSetupTranscript(props: {
  readonly setup: CommanderSetupState;
  readonly canStartThread: boolean;
  readonly onPickPicture: (text: string) => void;
  readonly onStartThread: () => void;
  readonly onRestart: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { setup } = props;
  const active = isCommanderSetupActive(setup);
  const lastIndex = setup.transcript.length - 1;

  return (
    <div
      role="log"
      aria-live="polite"
      aria-label={gt`New Commander`}
      data-commander-setup={setup.step}
      className="messages-timeline-row-frame"
    >
      <div className="chat-content-lane grid gap-3 pt-1 sm:pt-2">
        {setup.transcript.map((line, index) => {
          const isLast = index === lastIndex;
          const text = typeof line.text === "string" ? line.text : messages(line.text);
          if (line.role === "user") {
            return (
              <div
                key={line.id}
                className="ms-auto max-w-[80%] rounded-2xl bg-message px-3 py-2 text-sm text-message-foreground"
              >
                {text}
              </div>
            );
          }
          return (
            <div key={line.id} className="flex min-w-0 items-start gap-2">
              <CommanderAvatar
                picture={GUIDE_PICTURE}
                name={
                  BUILTIN_COMMANDERS.find((c) => c.picture === GUIDE_PICTURE)?.name ?? "Commander"
                }
                size={24}
                className="mt-0.5"
              />
              <div className="grid min-w-0 flex-1 gap-2">
                <p className="text-sm text-foreground">{text}</p>
                {line.kind === "picture-grid" ? (
                  <PictureGrid
                    enabled={isLast && setup.step === "picture"}
                    onPick={props.onPickPicture}
                  />
                ) : null}
                {line.kind === "done" && line.commander ? (
                  <DoneCard
                    line={line}
                    showActions={isLast && setup.step === "done"}
                    canStartThread={props.canStartThread}
                    onStartThread={props.onStartThread}
                    onRestart={props.onRestart}
                  />
                ) : null}
              </div>
            </div>
          );
        })}
        {active ? (
          <p className="ms-8 text-xs text-muted-foreground">
            {gt`Type your answer below, or 'cancel' to stop.`}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function PictureGrid(props: {
  readonly enabled: boolean;
  readonly onPick: (text: string) => void;
}) {
  return (
    <div className="grid grid-cols-4 gap-x-0.5 gap-y-2 sm:grid-cols-8">
      {COMMANDER_PICTURES.map((picture, index) => (
        <PictureChoice
          key={picture}
          picture={picture}
          number={index + 1}
          disabled={!props.enabled}
          onPick={() => props.onPick(String(index + 1))}
        />
      ))}
    </div>
  );
}

function DoneCard(props: {
  readonly line: CommanderSetupLine;
  readonly showActions: boolean;
  readonly canStartThread: boolean;
  readonly onStartThread: () => void;
  readonly onRestart: () => void;
}) {
  const gt = useGT();
  const commander = props.line.commander;
  if (!commander) return null;
  return (
    <div className="grid gap-3 rounded-2xl border border-border bg-card p-3">
      <div className="flex items-center gap-3">
        <CommanderAvatar picture={commander.picture} name={commander.name} size={56} />
        <p className="min-w-0 text-sm text-muted-foreground">{commander.role}</p>
      </div>
      {props.showActions ? (
        <div className="flex flex-wrap gap-2">
          {props.canStartThread ? (
            <Button size="sm" variant="outline" onClick={props.onStartThread}>
              {gt`Start a thread as ${{ name: commander.name }}`}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={props.onRestart}>
            {gt`Create another`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function PictureChoice(props: {
  readonly picture: CommanderPicture;
  readonly number: number;
  readonly disabled: boolean;
  readonly onPick: () => void;
}) {
  const label = BUILTIN_COMMANDERS.find((commander) => commander.picture === props.picture)?.name;
  return (
    <button
      type="button"
      disabled={props.disabled}
      aria-label={`${props.number} ${label ?? props.picture}`}
      onClick={props.onPick}
      className="grid w-full min-w-0 justify-items-center gap-1 rounded-lg px-0 py-1.5 text-center text-xs hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:pointer-events-none disabled:opacity-60"
    >
      <span className="relative">
        <CommanderAvatar picture={props.picture} name={label ?? props.picture} size={40} />
        <span className="absolute -end-1 -top-1 flex size-4 items-center justify-center rounded-full bg-foreground text-3xs font-medium text-background">
          {props.number}
        </span>
      </span>
      <span className="line-clamp-2 w-full justify-self-stretch text-center text-2xs leading-tight text-muted-foreground">
        {label}
      </span>
    </button>
  );
}
