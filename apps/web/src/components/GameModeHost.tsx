import type {
  DesktopGameModeSaved,
  DesktopGameModeSummary,
  DesktopGameModeWindow,
  ScopedThreadRef,
} from "@sparky/contracts";
import { T, useGT } from "gt-react";
import { FlagIcon, MicIcon, MicOffIcon, SquareIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useComposerHandleContext } from "~/composerHandleContext";
import {
  cancelGameModeSetup,
  closeGameMode,
  type GameModeState,
  markGameMode,
  setGameModeMicrophone,
  startGameMode,
  stopGameMode,
  useGameModeStore,
} from "~/gameMode/gameModeStore";
import {
  checkVoiceDestination,
  hasVoiceDestination,
  transcriberFor,
} from "~/gameMode/speechCapture";
import { useNowSecond } from "~/hooks/useNowSecond";
import { useVoiceTranscriptionDestination } from "~/speech/useEnvironmentSpeechInput";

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
import { Switch } from "./ui/switch";
import { toastManager } from "./ui/toast";

function formatClock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function useVoiceErrorToast() {
  const gt = useGT();
  return () => {
    toastManager.add({
      type: "error",
      title: gt`Your speech couldn't be turned into text`,
      description: gt`Check your voice input in Settings → Voice.`,
    });
  };
}

/** The setup dialog, recording bar and summary of game mode. Desktop only. */
export function GameModeHost() {
  const session = useGameModeStore((state) => state.session);
  switch (session.phase) {
    case "idle":
    case "starting":
      return null;
    case "setup":
      return (
        <DialogWindow key={session.tabId} onWindowClosed={cancelGameModeSetup}>
          <GameModeSetup threadRef={session.threadRef} tabId={session.tabId} />
        </DialogWindow>
      );
    case "recording":
      return <RecordingBar session={session} />;
    case "finishing":
      return (
        <FloatingPanel>
          <p className="px-2 py-1 text-muted-foreground text-sm">
            <T>Finishing the recording…</T>
          </p>
        </FloatingPanel>
      );
    case "review":
      return <ReviewCard threadRef={session.threadRef} summary={session.summary} />;
  }
}

function FloatingPanel({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-2 z-100 flex justify-center px-4">
      <div className="pointer-events-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg [-webkit-app-region:no-drag]">
        {children}
      </div>
    </div>
  );
}

function GameModeSetup({ threadRef, tabId }: { threadRef: ScopedThreadRef; tabId: string }) {
  const gt = useGT();
  const onVoiceError = useVoiceErrorToast();
  const destination = useVoiceTranscriptionDestination();
  // Only Windows can capture one program's window well enough to offer it.
  const offersPrograms = window.desktopBridge?.getClientPlatform() === "win32";
  const [program, setProgram] = useState(false);
  const [windows, setWindows] = useState<ReadonlyArray<DesktopGameModeWindow> | null>(null);
  const [windowId, setWindowId] = useState<string | null>(null);
  const [microphone, setMicrophone] = useState<"off" | "checking" | "on" | "unready">("off");
  const voiceAvailable = hasVoiceDestination(destination);

  const chooseProgram = async () => {
    setProgram(true);
    setWindowId(null);
    setWindows(null);
    const listed = await window.desktopBridge?.gameMode?.listWindows().catch(() => []);
    setWindows(listed ?? []);
  };

  const toggleMicrophone = async (on: boolean) => {
    if (!on) {
      setMicrophone("off");
      return;
    }
    setMicrophone("checking");
    const ready = await checkVoiceDestination(destination);
    // Switching it off while the check ran wins.
    setMicrophone((value) => (value === "checking" ? (ready ? "on" : "unready") : value));
  };

  const start = () => {
    const target =
      program && windowId
        ? ({ kind: "window", sourceId: windowId } as const)
        : ({ kind: "tab", tabId } as const);
    void startGameMode({
      threadRef,
      target,
      transcribe: microphone === "on" ? transcriberFor(destination) : null,
      onVoiceError,
    }).catch(() => {
      toastManager.add({ type: "error", title: gt`Couldn't start recording` });
    });
  };

  const microphoneHint = !voiceAvailable
    ? gt`Set up voice input in Settings → Voice first.`
    : microphone === "unready"
      ? gt`Voice input isn't ready. Check Settings → Voice.`
      : destination.label
        ? gt`${{ destination: destination.label }} turns your words into text. The sound isn't kept.`
        : gt`Your words are turned into text. The sound isn't kept.`;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancelGameModeSetup();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Play and record`}</DialogTitle>
          <DialogDescription>
            {gt`Play as you normally would. Your agent gets a log of what happened, so it can fix what felt wrong.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4 text-sm">
            {offersPrograms ? (
              <div className="flex gap-2">
                <Button
                  variant={program ? "ghost" : "secondary"}
                  size="sm"
                  aria-pressed={!program}
                  onClick={() => setProgram(false)}
                >
                  {gt`This tab`}
                </Button>
                <Button
                  variant={program ? "secondary" : "ghost"}
                  size="sm"
                  aria-pressed={program}
                  onClick={() => void chooseProgram()}
                >
                  {gt`A program window`}
                </Button>
              </div>
            ) : null}
            {program ? (
              windows === null ? (
                <p className="text-muted-foreground">{gt`Looking for windows…`}</p>
              ) : windows.length === 0 ? (
                <p className="text-muted-foreground">{gt`No windows found. Open your game first.`}</p>
              ) : (
                <ul className="grid max-h-48 grid-cols-2 gap-2 overflow-y-auto">
                  {windows.map((entry) => (
                    <li key={entry.id}>
                      <button
                        type="button"
                        aria-pressed={entry.id === windowId}
                        onClick={() => setWindowId(entry.id)}
                        className="flex w-full min-w-0 flex-col gap-1 rounded-md border p-1.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:border-primary aria-pressed:bg-accent"
                      >
                        <img src={entry.thumbnail} alt="" className="aspect-video object-contain" />
                        <span className="truncate text-xs" dir="auto">
                          {entry.name}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            ) : null}
            <div>
              <p className="font-medium">{gt`What gets recorded`}</p>
              <ul className="list-disc ps-5 text-muted-foreground">
                {program ? (
                  <>
                    <li>{gt`Pictures of the window you pick, every few seconds and when you mark`}</li>
                    <li>{gt`Not your keys or mouse`}</li>
                  </>
                ) : (
                  <>
                    <li>{gt`Keys and mouse buttons you press in this tab`}</li>
                    <li>{gt`Page changes, console errors, freezes and frame drops`}</li>
                    <li>{gt`Pictures of the tab every few seconds, and at each mark and error`}</li>
                  </>
                )}
                <li>{gt`Moments you mark with F8`}</li>
                <li>{gt`What you say, as text, if the microphone is on`}</li>
              </ul>
            </div>
            <p>
              {gt`An AI model from your provider will read what you add to the chat. Don't type passwords or other secrets while recording.`}
            </p>
            <p className="text-muted-foreground">
              {program
                ? gt`Nothing is sent until you send the message yourself. Recording stops after 20 minutes. A game in exclusive fullscreen may record as black, so use a window or borderless mode.`
                : gt`Nothing is sent until you send the message yourself. Recording stops after 20 minutes.`}
            </p>
            <label className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 flex-col">
                <span className="font-medium">{gt`Microphone`}</span>
                <span className="text-muted-foreground text-xs">{microphoneHint}</span>
              </span>
              <Switch
                checked={microphone === "on" || microphone === "checking"}
                disabled={!voiceAvailable}
                onCheckedChange={(on) => void toggleMicrophone(on)}
              />
            </label>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={cancelGameModeSetup}>
            {gt`Cancel`}
          </Button>
          <Button disabled={(program && !windowId) || microphone === "checking"} onClick={start}>
            {gt`Start`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function RecordingBar({ session }: { session: Extract<GameModeState, { phase: "recording" }> }) {
  const gt = useGT();
  const onVoiceError = useVoiceErrorToast();
  const destination = useVoiceTranscriptionDestination();
  const now = useNowSecond();
  const listening = session.microphone === "on";
  const voiceAvailable = hasVoiceDestination(destination);
  const microphoneLabel = listening
    ? gt`Turn the microphone off`
    : voiceAvailable
      ? gt`Turn the microphone on`
      : gt`Set up voice input in Settings → Voice first.`;

  return (
    <FloatingPanel>
      <div className="flex items-center gap-1" role="group" aria-label={gt`Game recording`}>
        <span aria-hidden className="ms-2 size-2 rounded-full bg-destructive" />
        <span className="px-1 text-sm tabular-nums">{formatClock(now - session.startedAt)}</span>
        <Button
          variant={listening ? "secondary" : "ghost"}
          size="icon-xs"
          aria-label={microphoneLabel}
          title={microphoneLabel}
          aria-pressed={listening}
          disabled={session.microphone === "opening" || (!listening && !voiceAvailable)}
          onClick={() =>
            void setGameModeMicrophone(listening ? null : transcriberFor(destination), onVoiceError)
          }
        >
          {listening ? <MicIcon /> : <MicOffIcon />}
        </Button>
        <Button
          variant="ghost"
          size="xs"
          // Keeps the keyboard in the game.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void markGameMode()}
        >
          <FlagIcon />
          {session.shortcut ? gt`Mark this moment (F8)` : gt`Mark this moment`}
          {session.marks > 0 ? <span className="tabular-nums">{session.marks}</span> : null}
        </Button>
        <Button variant="outline" size="xs" onClick={() => void stopGameMode()}>
          <SquareIcon />
          {gt({ context: "stop a game recording" })`Stop`}
        </Button>
      </div>
    </FloatingPanel>
  );
}

function ReviewCard({
  threadRef,
  summary,
}: {
  threadRef: ScopedThreadRef;
  summary: DesktopGameModeSummary;
}) {
  const gt = useGT();
  const composerRef = useComposerHandleContext();
  const [adding, setAdding] = useState(false);

  /** The composer, but only while it shows the chat the game was played from. */
  const composerForThread = () => {
    const composer = composerRef?.current;
    return composer?.attachmentLimitFor(threadRef, { name: "log.txt", type: "text/plain" })
      ? composer
      : null;
  };

  const attach = async (saved: DesktopGameModeSaved): Promise<boolean> => {
    const byPath = composerForThread()?.attachLocalFilePathToThread(threadRef, saved.directory);
    if (byPath === null || byPath === undefined) return false;
    if (await byPath) return true;
    // The chat's environment can't read this computer, so it gets the log and some pictures.
    const files = [
      new File([saved.log], "log.txt", { type: "text/plain" }),
      ...saved.pictures.map(
        (picture) =>
          new File([picture.data as Uint8Array<ArrayBuffer>], picture.name, { type: "image/jpeg" }),
      ),
    ];
    return (await composerForThread()?.attachFilesToThread(threadRef, files)) ?? false;
  };

  const addToMessage = async () => {
    if (!composerForThread()) {
      toastManager.add({ type: "error", title: gt`Open the chat you played from and try again.` });
      return;
    }
    setAdding(true);
    const saved = await window.desktopBridge?.gameMode?.save().catch(() => null);
    const added =
      saved != null &&
      (await attach(saved).catch(() => false)) &&
      composerForThread()?.insertTextAtEnd(saved.message, { ensureLeadingBoundary: true }) === true;
    setAdding(false);
    if (added) await closeGameMode(true);
    else {
      toastManager.add({ type: "error", title: gt`Couldn't add the recording to the message` });
    }
  };

  const rows = [
    [gt`Length`, formatClock(summary.durationMs)],
    [gt`Marked moments`, summary.marks],
    [gt`Errors`, summary.errors],
    [gt`Pictures`, summary.pictures],
  ] as const;

  return (
    <FloatingPanel>
      <div className="flex w-72 flex-col gap-3 p-2 text-sm" role="group">
        <p className="font-medium">{gt`Play session recorded`}</p>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-end tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="flex justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={adding}
            onClick={() => void closeGameMode(false)}
          >
            {gt`Throw away`}
          </Button>
          <Button size="sm" disabled={adding} onClick={() => void addToMessage()}>
            {gt`Add to message`}
          </Button>
        </div>
      </div>
    </FloatingPanel>
  );
}
