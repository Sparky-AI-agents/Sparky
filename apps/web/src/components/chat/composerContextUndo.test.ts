import { pastedSecretReference } from "@sparky/client-runtime/secret-request";
import { type PreviewAnnotationPayload } from "@sparky/contracts";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import {
  type ComposerImageAttachment,
  DraftId,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { buildMessageContext, previewAnnotationContextId } from "../../lib/composerContextRecords";
import {
  getRetainedContextPayloads,
  holdRemovedSecretFiles,
  reconcileAttachmentContextReferences,
  type RetainedAttachmentContextPayloads,
} from "./composerContextUndo";
import {
  clearAllComposerDraftHistory,
  clearComposerDraftHistory,
} from "./composerDraftHistoryCache";

const binary = new File(["binary"], "context.png", { type: "image/png" });
const image = {
  type: "image",
  id: "annotation-1",
  name: "annotation.png",
  mimeType: "image/png",
  sizeBytes: binary.size,
  previewUrl: "blob:annotation",
  file: binary,
} satisfies ComposerImageAttachment;
const annotation = {
  id: "annotation-1",
  pageUrl: "https://example.com",
  pageTitle: "Example",
  comment: "Fix this",
  elements: [],
  regions: [],
  strokes: [],
  styleChanges: [],
  screenshot: {
    dataUrl: "data:image/png;base64,YmluYXJ5",
    width: 1,
    height: 1,
    cropRect: { x: 0, y: 0, width: 1, height: 1 },
  },
  createdAt: "2026-01-01T00:00:00.000Z",
} satisfies PreviewAnnotationPayload;

function retention(): RetainedAttachmentContextPayloads {
  return { files: new Map(), previewAnnotations: new Map(), restoredQueuedImageIds: new Set() };
}

describe("reconcileAttachmentContextReferences", () => {
  it("restores an annotation and its screenshot attachment after undo", () => {
    const retained = retention();
    const removed = reconcileAttachmentContextReferences({
      referencedContextIds: new Set(),
      files: [],
      images: [image],
      previewAnnotations: [annotation],
      retained,
    });
    expect(removed.annotationIdsToRemove).toEqual(["annotation-1"]);

    const restored = reconcileAttachmentContextReferences({
      referencedContextIds: new Set([previewAnnotationContextId(annotation.id)]),
      files: [],
      images: [],
      previewAnnotations: [],
      retained,
    });
    expect(restored.annotationsToRestore).toEqual([{ annotation, image }]);
    expect(restored.annotationsToRestore[0]?.annotation.screenshot?.dataUrl).toBe(
      "data:image/png;base64,YmluYXJ5",
    );
    expect(restored.annotationsToRestore[0]?.image?.file).toBe(binary);
    expect(
      buildMessageContext({
        terminalContexts: [],
        reviewComments: [],
        previewAnnotations: restored.annotationsToRestore.map((entry) => entry.annotation),
        attachments: [
          {
            attachment: restored.annotationsToRestore[0]!.image!,
            attachmentId: "uploaded-screenshot",
          },
        ],
      })?.records,
    ).toEqual([
      expect.objectContaining({
        kind: "preview-annotation",
        screenshotContextId: "image_annotation-1",
      }),
      expect.objectContaining({
        kind: "image",
        contextId: "image_annotation-1",
        attachmentId: "uploaded-screenshot",
      }),
    ]);
  });
});

describe("holdRemovedSecretFiles", () => {
  const file = "/home/me/.sparky/secrets/files/0123456789abcdef0123456789abcdef";
  const withChip = `deploy with ${pastedSecretReference("API_KEY", file)} now`;
  const withoutChip = "deploy with now";

  function draftWithRemovedChip(sentPrompts: ReadonlyArray<string> = []) {
    const draftId = DraftId.make("draft-removed-secret");
    const store = useComposerDraftStore.getState();
    const discarded: string[] = [];
    onTestFinished(() => {
      store.clearComposerContent(draftId);
      clearAllComposerDraftHistory();
    });
    store.setPrompt(draftId, withoutChip);
    holdRemovedSecretFiles({
      before: withChip,
      after: withoutChip,
      retained: getRetainedContextPayloads(draftId),
      sentPrompts: () => sentPrompts,
      readDraftPrompt: () => store.getComposerDraft(draftId)?.prompt ?? "",
      discard: (discardedFile) => discarded.push(discardedFile),
    });
    return { draftId, store, discarded };
  }

  it("keeps a removed chip's file for undo, then deletes it when the draft is sent or cleared", async () => {
    const { draftId, store, discarded } = draftWithRemovedChip();
    await Promise.resolve();
    expect(discarded).toEqual([]);

    store.clearComposerContent(draftId);
    await Promise.resolve();
    expect(discarded).toEqual([file]);
  });

  it("keeps the file when undo put the chip back before the draft was sent", async () => {
    const { draftId, store, discarded } = draftWithRemovedChip();
    store.setPrompt(draftId, withChip);
    store.clearComposerContent(draftId);
    await Promise.resolve();
    expect(discarded).toEqual([]);
  });

  it("deletes the file when the draft's undo history ends", async () => {
    const { draftId, discarded } = draftWithRemovedChip();
    clearComposerDraftHistory(draftId);
    await Promise.resolve();
    expect(discarded).toEqual([file]);
  });

  it("never deletes a file that a sent message names", async () => {
    const { draftId, store, discarded } = draftWithRemovedChip([withChip]);
    store.clearComposerContent(draftId);
    await Promise.resolve();
    expect(discarded).toEqual([]);
  });
});
