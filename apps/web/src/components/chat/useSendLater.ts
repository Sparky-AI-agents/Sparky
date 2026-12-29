import type { ScopedThreadRef } from "@sparky/contracts";
import { CommandId } from "@sparky/contracts";
import { errorDisplayMessage } from "@sparky/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@sparky/client-runtime/state/runtime";
import { trimMessageText } from "@sparky/shared/model";
import { msg, useGT, useMessages } from "gt-react";
import { useRef } from "react";

import {
  composerDraftHasNonPromptContent,
  useComposerDraftStore,
  useComposerThreadDraft,
  type DraftId,
} from "../../composerDraftStore";
import { snapshotComposerSend } from "../ChatView.logic";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { randomUUID } from "~/lib/utils";
import { toastManager } from "../ui/toast";
import { restoreComposerDraft } from "./chatViewSend";
import { sendLaterBlock } from "./sendLater";

/** Writes the composer's message to go into its chat later, as one scheduled send. */
export function useSendLater(input: {
  readonly draftTarget: ScopedThreadRef | DraftId;
  /** Resets the composer's own copy of the prompt once the server accepts the send. */
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const draft = useComposerThreadDraft(input.draftTarget);
  const sendScheduled = useAtomCommand(serverEnvironment.sendScheduledTaskLater, {
    label: "composer send later",
    reportFailure: false,
  });
  const inFlight = useRef(false);
  // A new chat has no thread to send into yet, so it gets no send later.
  const threadRef = typeof input.draftTarget === "string" ? null : input.draftTarget;
  const block = sendLaterBlock({
    prompt: draft.prompt,
    hasNonPromptContent: composerDraftHasNonPromptContent(draft),
  });
  const blockedReason =
    block === null
      ? null
      : block === "empty"
        ? gt`Write a message to send later.`
        : block === "content"
          ? gt`Files and context can't be sent later yet. Send them now.`
          : gt`Commands can't be sent later yet.`;

  const schedule = async (runAt: Date) => {
    if (threadRef === null || blockedReason !== null || inFlight.current) return;
    inFlight.current = true;
    const result = await sendScheduled({
      environmentId: threadRef.environmentId,
      input: {
        commandId: CommandId.make(randomUUID()),
        threadId: threadRef.threadId,
        text: trimMessageText(draft.prompt),
        runAt: runAt.toISOString(),
      },
    });
    inFlight.current = false;
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        toastManager.add({
          type: "error",
          title: gt`Could not send later`,
          description:
            errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
            messages(msg("An error occurred.")),
        });
      }
      return;
    }
    useComposerDraftStore.getState().clearComposerContent(input.draftTarget);
    input.onSent();
  };

  return { threadRef, blockedReason, schedule };
}

/** Puts a scheduled message's text back in its composer, after anything typed since. */
export function restoreSendLaterText(draftTarget: ScopedThreadRef | DraftId, text: string) {
  restoreComposerDraft(
    draftTarget,
    snapshotComposerSend({
      prompt: text,
      images: [],
      files: [],
      terminalContexts: [],
      sendableTerminalContexts: [],
      previewAnnotations: [],
      reviewComments: [],
      threadContexts: [],
      browserTabContexts: [],
      environmentContexts: [],
      replyTo: null,
    }),
  );
}
