import { resolveQueuedEditExit } from "@sparky/client-runtime/queued-run-edit";
import type {
  BrowserTabContextRecord,
  ChatAttachment,
  ChatFileAttachment,
  ChatImageAttachment,
  ComposerContextId,
  ComposerContextRecord,
  EnvironmentContextRecord,
  EnvironmentId,
  ModelSelection,
  OrchestrationMessageContext,
  PreviewAnnotationPayload,
  ResponseContextRecord,
  ThreadContextRecord,
  ThreadId,
} from "@sparky/contracts";
import { replaceComposerContextReferences } from "@sparky/shared/composerContextReferences";
import { restoreTrailingTokenSpace } from "@sparky/shared/composerInlineTokens";
import * as Equal from "effect/Equal";
import {
  composerDraftHasUserContent,
  composerTargetKey,
  useComposerDraftStore,
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerThreadDraftState,
  type ComposerThreadTarget,
} from "../../composerDraftStore";
import { getMessages, msg } from "gt-react";

import { movePendingKeys } from "./pendingKeys";
import { discardComposerDraftContent } from "../../lib/discardComposerDraft";
import {
  asKnownContextRecord,
  attachmentContextRecord,
  isResponseContextRecord,
  isSameComposerContextPayload,
  previewAnnotationContextReference,
  previewAnnotationFromRecord,
  reviewCommentContextReference,
  reviewCommentFromRecord,
  terminalContextDraftFromRecord,
  terminalContextReference,
} from "../../lib/composerContextRecords";
import {
  collectInlineContextIds,
  formatInlineContextReference,
  producerIdFromComposerContextId,
  removeInlineContextReference,
  type ComposerContextReference,
} from "../../lib/composerContextReferences";
import { elementContextToPreviewAnnotation } from "../../lib/elementContext";
import { collectComposerPromptInlineTokens } from "../../composer-editor-mentions";
import type { TerminalContextDraft } from "../../lib/terminalContext";
import type { ReviewCommentContext } from "../../reviewCommentContext";

export function isQueuedImageAttachment(
  attachment: ChatAttachment,
): attachment is ChatImageAttachment {
  return attachment.type === "image";
}

export function isQueuedFileAttachment(
  attachment: ChatAttachment,
): attachment is ChatFileAttachment {
  return attachment.type === "file";
}

export function attachmentContextIdsForRecord(
  context: OrchestrationMessageContext | undefined,
  attachment: Pick<ChatAttachment, "id" | "type">,
): ComposerContextId[] {
  return (context?.records ?? []).flatMap((record) =>
    record.kind === attachment.type &&
    "attachmentId" in record &&
    record.attachmentId === attachment.id
      ? [record.contextId]
      : [],
  );
}

export function matchRestorableQueuedAttachment(input: {
  readonly environmentId: EnvironmentId;
  readonly sourceEnvironmentId: EnvironmentId | null;
  readonly record: Extract<ComposerContextRecord, { kind: "image" | "file" }>;
  readonly removedQueuedAttachments: ReadonlyArray<{
    readonly attachment: ChatAttachment;
    readonly contextIds: ReadonlyArray<ComposerContextId>;
  }>;
}): { readonly attachment: ChatAttachment; readonly contextId: ComposerContextId } | null {
  if (input.sourceEnvironmentId !== input.environmentId) return null;
  const match = input.removedQueuedAttachments.find(
    ({ attachment, contextIds }) =>
      (isQueuedImageAttachment(attachment) || isQueuedFileAttachment(attachment)) &&
      attachment.type === input.record.kind &&
      contextIds.some((contextId) =>
        isSameComposerContextPayload(
          attachmentContextRecord({
            attachment,
            attachmentId: attachment.id,
            contextId,
          }),
          input.record,
        ),
      ),
  );
  if (!match || match.contextIds.length === 0) return null;
  const contextId =
    match.contextIds.find((candidate) => candidate === input.record.contextId) ??
    match.contextIds[0]!;
  return { attachment: match.attachment, contextId };
}

/** A sent message's inline context as edit draft fields, with the text's chips matched to them. */
export function hydrateQueuedEditContext(input: {
  readonly threadId: ThreadId;
  readonly sentText: string;
  readonly context: OrchestrationMessageContext | undefined;
}) {
  const referenced = new Set(collectInlineContextIds(input.sentText));
  const records = (input.context?.records ?? []).filter((record) =>
    referenced.has(record.contextId),
  );
  // A reply shows above the composer while its message is edited, not as a chip in the text.
  // Only the reply the text still points at: a removed or replaced one stays behind as a record.
  const reply = records.find(isResponseContextRecord) ?? null;
  const terminalContexts: TerminalContextDraft[] = [];
  const reviewComments: ReviewCommentContext[] = [];
  const previewAnnotations: PreviewAnnotationPayload[] = [];
  // The draft setters add a chip for any entry the text doesn't name, so a changed id is renamed.
  const renamedChips = new Map<string, string>();
  const matchChip = (contextId: string, reference: ComposerContextReference) => {
    if (reference.contextId !== contextId) {
      renamedChips.set(contextId, formatInlineContextReference(reference));
    }
  };
  for (const candidate of records) {
    const record = asKnownContextRecord(candidate);
    switch (record?.kind) {
      case "terminal": {
        const terminal = terminalContextDraftFromRecord(record, input.threadId);
        terminalContexts.push(terminal);
        matchChip(record.contextId, terminalContextReference(terminal));
        break;
      }
      case "review-comment": {
        const comment = reviewCommentFromRecord(record);
        reviewComments.push(comment);
        matchChip(record.contextId, reviewCommentContextReference(comment));
        break;
      }
      case "preview-annotation":
      case "element": {
        // The draft has no element field, so an older element record becomes an annotation.
        const annotation =
          record.kind === "preview-annotation"
            ? previewAnnotationFromRecord(record)
            : elementContextToPreviewAnnotation(
                record,
                producerIdFromComposerContextId("element", record.contextId),
                new Date().toISOString(),
              );
        previewAnnotations.push(annotation);
        matchChip(record.contextId, previewAnnotationContextReference(annotation));
        break;
      }
    }
  }
  const prompt = reply
    ? removeInlineContextReference(input.sentText, reply.contextId).prompt
    : input.sentText;
  const text = restoreTrailingTokenSpace(
    replaceComposerContextReferences(
      prompt,
      (occurrence) => renamedChips.get(occurrence.contextId) ?? occurrence.source,
    ),
    collectComposerPromptInlineTokens,
  );
  return {
    text,
    reply,
    threadContexts: records.filter(
      (record): record is ThreadContextRecord => record.kind === "thread",
    ),
    browserTabContexts: records.filter(
      (record): record is BrowserTabContextRecord => record.kind === "browser-tab",
    ),
    environmentContexts: records.filter(
      (record): record is EnvironmentContextRecord => record.kind === "environment",
    ),
    terminalContexts,
    reviewComments,
    previewAnnotations,
  };
}

/**
 * A sent annotation can't be edited, and the draft's copy of it is lossy and has no link to a sent
 * screenshot, so the sent record is saved again.
 */
export function keepSentAnnotationRecords(input: {
  readonly records: ReadonlyArray<ComposerContextRecord>;
  readonly context: OrchestrationMessageContext | undefined;
  readonly keptRecords: ReadonlyArray<ComposerContextRecord>;
}): ComposerContextRecord[] {
  const sentById = new Map(
    (input.context?.records ?? []).map((record) => [record.contextId, record]),
  );
  const keptIds = new Set(input.keptRecords.map((record) => record.contextId));
  return input.records.map((record) => {
    const rebuilt = asKnownContextRecord(record);
    const sent = asKnownContextRecord(sentById.get(record.contextId));
    if (rebuilt?.kind !== "preview-annotation" || sent?.kind !== "preview-annotation") {
      return record;
    }
    // A screenshot attached during the edit replaces the sent one.
    if (rebuilt.screenshotContextId !== undefined) return record;
    const { screenshotContextId, ...unlinked } = sent;
    return screenshotContextId !== undefined && !keptIds.has(screenshotContextId) ? unlinked : sent;
  });
}

const DRAFT_CONTEXT_FIELDS = [
  "terminalContexts",
  "reviewComments",
  "previewAnnotations",
  "threadContexts",
  "browserTabContexts",
  "environmentContexts",
] as const;

export function discardQueuedEditDraft(target: ComposerThreadTarget): void {
  discardComposerDraftContent(target);
  useComposerDraftStore.getState().clearDraftThread(target);
}

export function recoverQueuedMessageEdit(input: {
  readonly editTarget: ComposerThreadTarget;
  readonly threadTarget: ComposerThreadTarget;
  readonly originalText: string;
  readonly originalModelSelection?: ModelSelection;
  readonly originalReplyTo: ResponseContextRecord | null;
  /** The edit draft as opened; a record can change without changing the prompt. */
  readonly originalDraft?: ComposerThreadDraftState | null;
  readonly removedExistingAttachment?: boolean;
  readonly existingAttachmentContextIds?: ReadonlyArray<string>;
}): "kept" | "discarded" | "clean" {
  const store = useComposerDraftStore.getState();
  const draft = store.getComposerDraft(input.editTarget);
  const strippedPrompt =
    draft && (input.existingAttachmentContextIds?.length ?? 0) > 0
      ? input.existingAttachmentContextIds!.reduce(
          (prompt, contextId) => removeInlineContextReference(prompt, contextId).prompt,
          draft.prompt,
        )
      : draft?.prompt;
  const recoveredDraft =
    draft && strippedPrompt !== undefined && strippedPrompt !== draft.prompt
      ? { ...draft, prompt: strippedPrompt }
      : draft;
  const modelSelection = draft?.activeProvider
    ? draft.modelSelectionByProvider[draft.activeProvider]
    : undefined;
  const modelChanged =
    modelSelection !== undefined && !Equal.equals(modelSelection, input.originalModelSelection);
  const originalDraft = input.originalDraft;
  const contextChanged =
    draft !== null &&
    originalDraft != null &&
    DRAFT_CONTEXT_FIELDS.some((field) => !Equal.equals(draft[field], originalDraft[field]));
  const recovery = resolveQueuedEditExit({
    editChanged:
      modelChanged ||
      contextChanged ||
      input.removedExistingAttachment === true ||
      !Equal.equals(draft?.replyTo ?? null, input.originalReplyTo) ||
      (draft !== null &&
        (draft.prompt !== input.originalText || draft.images.length > 0 || draft.files.length > 0)),
    // A cleared edit has nothing to put back, so it can only be discarded.
    threadDraftEmpty:
      composerDraftHasUserContent(recoveredDraft) &&
      !composerDraftHasUserContent(store.getComposerDraft(input.threadTarget)),
  });
  // Keys can join an occupied draft without copying the original queued message back into it.
  const movedKeys = movePendingKeys(
    composerTargetKey(input.editTarget),
    composerTargetKey(input.threadTarget),
  );
  if (recovery === "kept") {
    if (draft && strippedPrompt !== undefined && strippedPrompt !== draft.prompt) {
      store.setPrompt(input.editTarget, strippedPrompt);
    }
    store.moveComposerContent(input.editTarget, input.threadTarget);
    if (modelChanged)
      store.setModelSelection(input.threadTarget, modelSelection, {
        explicit: true,
        replaceOptions: true,
      });
    store.clearComposerContent(input.editTarget);
    store.clearDraftThread(input.editTarget);
  } else {
    discardQueuedEditDraft(input.editTarget);
  }
  return movedKeys && recovery === "clean" ? "kept" : recovery;
}

export async function prepareQueuedEditAttachments(input: {
  readonly existingAttachments: ReadonlyArray<ChatAttachment>;
  readonly images: ReadonlyArray<ComposerImageAttachment>;
  readonly files: ReadonlyArray<ComposerFileAttachment>;
  readonly uploadFiles: (
    files: ReadonlyArray<ComposerFileAttachment>,
  ) => Promise<ReadonlyArray<ChatAttachment>>;
  readonly readImage: (file: File) => Promise<string>;
}) {
  const files = input.files.length === 0 ? [] : await input.uploadFiles(input.files);
  if (files.length !== input.files.length)
    throw new Error((await getMessages())(msg("Retry or remove failed uploads before saving.")));
  const images = await Promise.all(
    input.images.map(async (image) => ({
      type: "image" as const,
      id: image.id,
      name: image.name,
      mimeType: image.mimeType,
      sizeBytes: image.sizeBytes,
      dataUrl: await input.readImage(image.file),
      ...(image.source ? { source: image.source } : {}),
    })),
  );
  return [...input.existingAttachments, ...images, ...files];
}
