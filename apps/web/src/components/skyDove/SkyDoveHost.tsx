import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_CLIENT_SETTINGS,
  SKYDOVE_FRAME_NAME,
  type ProviderInstanceId,
  type ScopedThreadRef,
} from "@sparky/contracts";
import { createModelSelection } from "@sparky/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import * as Option from "effect/Option";
import { useEffect, useRef } from "react";

import {
  checkVoiceDestination,
  hasVoiceDestination,
  startSpeechCapture,
  transcriberFor,
} from "../../gameMode/speechCapture";
import {
  useClientSettings,
  usePrimarySettings,
  useUpdatePrimarySettings,
} from "../../hooks/useSettings";
import { useScratchProject } from "../../hooks/useScratchProject";
import { newMessageId, newThreadId } from "../../lib/utils";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useQuietThreadShell } from "../../state/entities";
import { primaryServerProvidersAtom } from "../../state/server";
import { useEnvironmentThread, threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { pauseMediaForDictation } from "../../speech/mediaPlayback";
import { useVoiceTranscriptionDestination } from "../../speech/useEnvironmentSpeechInput";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { mountSkyDoveBar } from "../../skyDove/skyDoveBar";
import {
  answered,
  awaitedMessageId,
  closeBar,
  failed,
  getSkyDoveState,
  hear,
  registerSkyDove,
  registerTextBoxFocus,
  setMic,
  stopCurrentTurn,
  takeTextBoxRequest,
  useSkyDoveState,
} from "../../skyDove/skyDoveSession";
import { SKYDOVE_GUIDE } from "../../skyDove/voiceRules";

// A run in one of these has ended, and its answer is final.
const ENDED_RUN_STATUSES = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);
const POPUP_SIZE = "width=520,height=74";

/** The bar, the thread that answers it, and the voice. Mounted once in the app shell. */
export function SkyDoveHost() {
  const bridge = window.desktopBridge?.skyDove;
  const state = useSkyDoveState();
  const navigate = useNavigate();
  const gt = useGT();
  const messages = useMessages();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const settings = usePrimarySettings();
  const updateSettings = useUpdatePrimarySettings();
  const { scratchEnvironmentId, openScratchProject } = useScratchProject();
  const destination = useVoiceTranscriptionDestination();
  const providers = useAtomValue(primaryServerProvidersAtom);
  const clientSettings = useClientSettings();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const interruptTurn = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });

  const threadId = settings.skyDove.threadId;
  const environmentId = scratchEnvironmentId(primaryEnvironmentId);
  const threadRef: ScopedThreadRef | null =
    environmentId !== null && threadId !== null ? { environmentId, threadId } : null;
  const shell = useQuietThreadShell(threadRef);
  // Reading it subscribes to the thread's messages, so only while the bar is open.
  const openRef = state.open ? threadRef : null;
  const thread = useEnvironmentThread(openRef?.environmentId ?? null, openRef?.threadId ?? null);
  const projection = Option.getOrNull(thread.data);

  const popup = useRef<Window | null>(null);
  const render = useRef<ReturnType<typeof mountSkyDoveBar> | null>(null);
  const capture = useRef<Awaited<ReturnType<typeof startSpeechCapture>> | null>(null);
  const releaseMedia = useRef<(() => void) | null>(null);

  // Registered on every render, so the session always reads the current thread and settings.
  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- hands the session the current thread, settings and commands, which only React holds
  useEffect(() => {
    registerSkyDove({
      threadId,
      newThreadId,
      voice: settings.skyDove.voice,
      listenOnOpen: settings.skyDove.listenOnOpen,
      newMessageId,
      halt: () => bridge?.halt(),
      accepted: settings.skyDove.accepted,
      needsConsent: () => void navigate({ to: "/settings/skydove" }),
      guide: [
        SKYDOVE_GUIDE,
        settings.skyDove.instructions,
        ...settings.skyDove.rules.map((rule) => `Remembered rule: ${rule}`),
      ]
        .filter(Boolean)
        .join("\n"),
      capture: () =>
        bridge
          ? bridge.capture()
          : Promise.resolve({
              image: null,
              text: gt`The screen is not available in this window.`,
            }),
      setSession: (session) => void bridge?.setSession(session),
      note: (note) => void bridge?.note(note),
      interrupt: (id) => {
        if (environmentId !== null) void interruptTurn({ environmentId, input: { threadId: id } });
      },
      startMic: async () => {
        if (!settings.skyDove.voice) return false;
        if (!hasVoiceDestination(destination) || !(await checkVoiceDestination(destination))) {
          return false;
        }
        const transcribe = transcriberFor(destination);
        if (!transcribe) return false;
        if (
          clientSettings.voicePauseMediaWhileDictating ??
          DEFAULT_CLIENT_SETTINGS.voicePauseMediaWhileDictating
        ) {
          releaseMedia.current = pauseMediaForDictation();
        }
        capture.current = await startSpeechCapture({
          transcribe,
          onText: (_spokenAt, text) => hear(text, true),
          onError: () => void setMic(false),
        }).catch(() => null);
        return capture.current !== null;
      },
      stopMic: () => {
        const running = capture.current;
        capture.current = null;
        void running?.stop();
        releaseMedia.current?.();
        releaseMedia.current = null;
      },
      send: async ({ threadId: id, create, messageId, text, image, steer }) => {
        const modelSelection =
          settings.skyDove.modelSelection ?? settings.defaultModelSelection ?? null;
        if (environmentId === null || (create && modelSelection === null)) return false;
        const message = {
          messageId,
          role: "user" as const,
          text,
          attachments: image ? [image] : [],
        };
        const createdAt = new Date().toISOString();
        const project = create ? await openScratchProject(environmentId) : null;
        if (create && (project === null || modelSelection === null)) return false;
        const result = await startTurn({
          environmentId,
          input: {
            threadId: id,
            message,
            ...(modelSelection === null ? {} : { modelSelection }),
            ...(create && project !== null && modelSelection !== null
              ? {
                  bootstrap: {
                    createThread: {
                      projectId: project.id,
                      title: "SkyDove",
                      modelSelection,
                      runtimeMode: "approval-required" as const,
                      interactionMode: DEFAULT_INTERACTION_MODE,
                      branch: null,
                      worktreePath: null,
                      createdAt,
                    },
                  },
                }
              : {}),
            runtimeMode: "approval-required" as const,
            interactionMode: DEFAULT_INTERACTION_MODE,
            createdAt,
            dispatchMode: steer ? "steer" : "auto",
          },
        });
        if (result._tag !== "Success") return false;
        if (create) void updateSettings({ skyDove: { threadId: id } });
        return true;
      },
    });
  });

  // The task's outcome is its run's: the run of the message SkyDove sent. Once that run has ended, its
  // assistant messages are the answer (a run can end with several), and a run that did not complete
  // ends the task with a short reason.
  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- keeps the bar and its note in step with the server's run, which arrives from the server
  useEffect(() => {
    const messageId = awaitedMessageId();
    if (projection === null || messageId === null) return;
    const run = projection.runs.find((entry) => entry.userMessageId === messageId);
    if (run === undefined || !ENDED_RUN_STATUSES.has(run.status)) return;
    if (run.status === "completed") {
      const text = projection.messages
        .filter((message) => message.runId === run.id && message.role === "assistant")
        .map((message) => message.text)
        .join("\n\n");
      answered(text);
      return;
    }
    const reason = shell?.runtime?.lastError;
    failed(
      reason
        ? msg`Stopped: ${{ reason: reason.slice(0, 60) }}`
        : msg`Stopped before an answer (${{ status: run.status }})`,
    );
  }, [projection, shell]);

  /** The bar's "…" menu: the model choices, Settings, and Close SkyDove. The bar stays open. */
  const openMenu = async () => {
    const menu = window.desktopBridge?.skyDove;
    if (!menu) return;
    const current = settings.skyDove.modelSelection ?? settings.defaultModelSelection ?? null;
    const options = getCustomModelOptionsByInstance(settings, providers, null, null);
    const models = providerInstanceEntriesFor(providers, settings, null)
      .filter((entry) => entry.enabled && entry.isAvailable)
      .flatMap((entry) =>
        (options.get(entry.instanceId) ?? []).map((model) => ({
          id: `model:${entry.instanceId}\n${model.slug}`,
          label: `${entry.displayName} · ${model.name}`,
          kind: "radio" as const,
          checked: current?.instanceId === entry.instanceId && current.model === model.slug,
        })),
      );
    const items = [
      ...models,
      ...(models.length > 0
        ? [{ id: "separator", label: "-", kind: "separator" as const, checked: false }]
        : []),
      { id: "settings", label: gt`Settings`, kind: "action" as const, checked: false },
      { id: "close", label: gt`Close SkyDove`, kind: "action" as const, checked: false },
    ];
    const choice = await menu.menu({ items });
    if (choice === "close") return void closeBar();
    if (choice === "settings") {
      void window.desktopBridge?.revealWindow();
      return void navigate({ to: "/settings/skydove" });
    }
    if (choice?.startsWith("model:")) {
      const [instanceId, model] = choice.slice("model:".length).split("\n");
      if (instanceId && model) {
        void updateSettings({
          skyDove: {
            modelSelection: createModelSelection(instanceId as ProviderInstanceId, model),
          },
        });
      }
    }
  };

  // The bar's handlers are made once per pop-out, so they call the menu through this ref.
  const openMenuRef = useRef<() => Promise<void>>(async () => undefined);
  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- keeps the pop-out's menu handler on the current settings and providers, which only React holds
  useEffect(() => {
    openMenuRef.current = openMenu;
  });

  // The text box is focused from the bar's own document; the desktop gives the bar the keyboard first.
  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- registers the focus action for the open bar, which lives outside React
  useEffect(() => {
    registerTextBoxFocus(() => {
      void bridge?.focus();
      render.current?.focusText();
    });
    return () => registerTextBoxFocus(null);
  }, [bridge]);

  // The bar is a pop-out the desktop opens when the session opens, and closes when it closes.
  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- opens and closes a separate window, which lives outside React
  useEffect(() => {
    if (!state.open) {
      popup.current?.close();
      popup.current = null;
      render.current = null;
      return;
    }
    if (popup.current && !popup.current.closed) return;
    if (!bridge) return;
    let cancelled = false;
    void window.desktopBridge?.allowThreadPopout(SKYDOVE_FRAME_NAME);
    void Promise.resolve().then(() => {
      if (cancelled) return;
      const win = window.open("about:blank", SKYDOVE_FRAME_NAME, POPUP_SIZE);
      if (!win) return void closeBar();
      popup.current = win;
      win.addEventListener("pagehide", () => {
        if (popup.current === win) {
          popup.current = null;
          void closeBar();
        }
      });
      render.current = mountSkyDoveBar(win.document, {
        text: (text) => hear(text, false),
        stop: stopCurrentTurn,
        mic: () => void setMic(!getSkyDoveState().mic),
        more: () => void openMenuRef.current(),
        focusInput: () => void bridge.focus(),
        blurInput: () => undefined,
      });
      render.current.update(getSkyDoveState(), messages);
      if (takeTextBoxRequest()) render.current.focusText();
    });
    return () => {
      cancelled = true;
    };
  }, [state.open, bridge, messages]);

  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- paints the pop-out document, which only this effect can reach
  useEffect(() => {
    render.current?.update(state, messages);
  }, [state, messages]);

  return null;
}
