import type {
  DesignId,
  DesignPage,
  DesignVariation,
  PreviewAnnotationPayload,
  ScopedThreadRef,
} from "@sparky/contracts";
import { hostedDesignLink } from "@sparky/shared/threadLinks";

import { configuredHostedAppUrl } from "~/hostedPairing";
import { randomUUID } from "~/lib/utils";

import type { FrameElement } from "./designDocument";

/** One variation is just its page to the reader. */
export const frameName = (page: DesignPage, variation: DesignVariation) =>
  page.variations.length === 1 ? page.name : `${page.name} · ${variation.name}`;

/** A comment on a design, as the composer chip that comments on browser pages already use. */
export function designAnnotation(input: {
  readonly threadRef: ScopedThreadRef;
  readonly designId: DesignId;
  readonly page: DesignPage;
  readonly variation: DesignVariation;
  readonly element: FrameElement | null;
  readonly comment: string;
}): PreviewAnnotationPayload {
  const { element, variation } = input;
  const createdAt = new Date().toISOString();
  const pageTitle = frameName(input.page, variation);
  // The agent reads both ids from the link to know which variation to change.
  const link = hostedDesignLink(input.threadRef, input.designId, configuredHostedAppUrl());
  const pageUrl = `${link}&variation=${encodeURIComponent(variation.id)}`;
  return {
    id: randomUUID(),
    pageUrl,
    pageTitle,
    comment: input.comment,
    elements: element
      ? [
          {
            id: randomUUID(),
            rect: element.rect,
            element: {
              pageUrl,
              pageTitle,
              tagName: element.label.split(" ", 1)[0] ?? "",
              selector: element.path,
              htmlPreview: element.label,
              componentName: null,
              source: null,
              stack: [],
              styles: "",
              pickedAt: createdAt,
            },
          },
        ]
      : [],
    regions: [],
    strokes: [],
    styleChanges: [],
    screenshot: null,
    createdAt,
  };
}
