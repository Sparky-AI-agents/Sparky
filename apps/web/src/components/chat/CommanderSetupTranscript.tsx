import { COMMANDER_PICTURES, type CommanderPicture } from "@sparky/contracts";
import { BUILTIN_COMMANDERS } from "@sparky/shared/commanders";
import { useGT, useMessages } from "gt-react";

import { cn } from "~/lib/utils";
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
                size={20}
                className="shrink-0"
              />
              <div className="grid min-w-0 flex-1 gap-2">
                <p className="text-sm text-foreground">{text}</p>
                {line.kind === "job-prompt" ? (
                  <p className="text-xs text-muted-foreground">
                    {gt`For example: Reviews pull requests for bugs and unclear code.`}
                  </p>
                ) : null}
                {line.kind === "picture-grid" ? (
                  <PictureGrid
                    enabled={isLast && setup.step === "picture"}
                    chosen={chosenPictureNumber(setup.transcript, index)}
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
          <p className="ms-7 text-xs text-muted-foreground">
            {gt`Type your answer below, or 'cancel' to stop.`}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The number the user typed or clicked right after the picture grid at `gridIndex`, if any. */
function chosenPictureNumber(
  transcript: ReadonlyArray<CommanderSetupLine>,
  gridIndex: number,
): number | null {
  const next = transcript[gridIndex + 1];
  if (next?.role !== "user" || typeof next.text !== "string") return null;
  const number = Number.parseInt(next.text.replace(/[^0-9]/g, ""), 10);
  return Number.isInteger(number) && number >= 1 && number <= COMMANDER_PICTURES.length
    ? number
    : null;
}

function PictureGrid(props: {
  readonly enabled: boolean;
  readonly chosen: number | null;
  readonly onPick: (text: string) => void;
}) {
  return (
    <div className="grid grid-cols-4 content-start items-start gap-x-2 gap-y-2">
      {COMMANDER_PICTURES.map((picture, index) => (
        <PictureChoice
          key={picture}
          picture={picture}
          number={index + 1}
          selected={props.chosen === index + 1}
          dimmed={props.chosen !== null && props.chosen !== index + 1}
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
        <div className="grid min-w-0 gap-0.5">
          <p className="truncate text-sm font-medium text-foreground">{commander.name}</p>
          <p className="min-w-0 text-sm text-muted-foreground">{commander.role}</p>
        </div>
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
  readonly selected: boolean;
  readonly dimmed: boolean;
  readonly disabled: boolean;
  readonly onPick: () => void;
}) {
  const gt = useGT();
  // The picture is only a look, so the button shows its number and nothing else.
  const label = gt`Picture ${{ number: props.number }}`;
  return (
    <button
      type="button"
      disabled={props.disabled}
      aria-label={label}
      onClick={props.onPick}
      aria-pressed={props.selected}
      className={cn(
        "grid w-full min-w-0 justify-items-center rounded-lg px-1 py-2 text-center text-xs hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:pointer-events-none",
        props.selected
          ? "bg-accent ring-1 ring-inset ring-ring disabled:opacity-100"
          : props.dimmed
            ? "disabled:opacity-40"
            : "disabled:opacity-60",
      )}
    >
      <span className="relative">
        <CommanderAvatar picture={props.picture} name={label} size={44} />
        <span className="absolute -end-1 -top-1 flex size-4 items-center justify-center rounded-full bg-foreground text-3xs font-medium text-background">
          {props.number}
        </span>
      </span>
    </button>
  );
}
