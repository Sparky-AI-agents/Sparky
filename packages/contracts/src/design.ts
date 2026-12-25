import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";

const makeDesignId = <Brand extends string>(brand: Brand) =>
  TrimmedNonEmptyString.pipe(Schema.brand(brand));

export const DesignId = makeDesignId("DesignId");
export type DesignId = typeof DesignId.Type;
export const DesignPageId = makeDesignId("DesignPageId");
export type DesignPageId = typeof DesignPageId.Type;
export const DesignVariationId = makeDesignId("DesignVariationId");
export type DesignVariationId = typeof DesignVariationId.Type;
export const DesignCommentId = makeDesignId("DesignCommentId");
export type DesignCommentId = typeof DesignCommentId.Type;

export const DesignName = TrimmedNonEmptyString.check(Schema.isMaxLength(120));
export const DesignCommentBody = TrimmedNonEmptyString.check(Schema.isMaxLength(4_000));

export const DesignVariation = Schema.Struct({
  id: DesignVariationId,
  name: DesignName,
  /** Frame size in CSS pixels. Content past it is clipped. */
  width: Schema.Int,
  height: Schema.Int,
  /** The design revision that last changed this variation's HTML or CSS. */
  revision: Schema.Int,
});
export type DesignVariation = typeof DesignVariation.Type;

/** One screen. Its variations sit side by side on the canvas. */
export const DesignPage = Schema.Struct({
  id: DesignPageId,
  name: DesignName,
  variations: Schema.Array(DesignVariation),
});
export type DesignPage = typeof DesignPage.Type;

export const DesignComment = Schema.Struct({
  id: DesignCommentId,
  variationId: DesignVariationId,
  /** CSS selector of the commented element; null for a comment on the whole page. */
  elementPath: Schema.NullOr(Schema.String.check(Schema.isMaxLength(2_000))),
  /** The element as a person would name it, such as `button "Sign up"`. */
  elementLabel: Schema.NullOr(Schema.String.check(Schema.isMaxLength(200))),
  body: DesignCommentBody,
  createdAt: IsoDateTime,
  resolvedAt: Schema.NullOr(IsoDateTime),
});
export type DesignComment = typeof DesignComment.Type;

/** A design without its HTML and CSS, which are read per variation. */
export const Design = Schema.Struct({
  id: DesignId,
  projectId: ProjectId,
  title: DesignName,
  /** Goes up on every change. */
  revision: Schema.Int,
  updatedAt: IsoDateTime,
  pages: Schema.Array(DesignPage),
  comments: Schema.Array(DesignComment),
});
export type Design = typeof Design.Type;

export const DesignSummary = Schema.Struct({
  id: DesignId,
  title: DesignName,
  revision: Schema.Int,
  updatedAt: IsoDateTime,
});
export type DesignSummary = typeof DesignSummary.Type;

export const DesignSource = Schema.Struct({ html: Schema.String, css: Schema.String });
export type DesignSource = typeof DesignSource.Type;

export const DesignListInput = Schema.Struct({ projectId: ProjectId });
export type DesignListInput = typeof DesignListInput.Type;
export const DesignListResult = Schema.Struct({ designs: Schema.Array(DesignSummary) });
export type DesignListResult = typeof DesignListResult.Type;

export const DesignRefInput = Schema.Struct({ designId: DesignId });
export type DesignRefInput = typeof DesignRefInput.Type;
export const DesignGetInput = Schema.Struct({
  designId: DesignId,
  /** The listed revision, so a client caches one read per change. */
  revision: Schema.Int,
});
export type DesignGetInput = typeof DesignGetInput.Type;
export const DesignVariationInput = Schema.Struct({
  designId: DesignId,
  variationId: DesignVariationId,
});
export type DesignVariationInput = typeof DesignVariationInput.Type;
export const DesignSourceInput = Schema.Struct({
  designId: DesignId,
  variationId: DesignVariationId,
  /** The variation's revision, so a client caches one read per change. */
  revision: Schema.Int,
});
export type DesignSourceInput = typeof DesignSourceInput.Type;
export const DesignAddCommentInput = Schema.Struct({
  designId: DesignId,
  variationId: DesignVariationId,
  elementPath: DesignComment.fields.elementPath,
  elementLabel: DesignComment.fields.elementLabel,
  body: DesignCommentBody,
});
export type DesignAddCommentInput = typeof DesignAddCommentInput.Type;
export const DesignSetCommentResolvedInput = Schema.Struct({
  designId: DesignId,
  commentId: DesignCommentId,
  resolved: Schema.Boolean,
});
export type DesignSetCommentResolvedInput = typeof DesignSetCommentResolvedInput.Type;

export class DesignNotFoundError extends Schema.TaggedError<DesignNotFoundError>()(
  "DesignNotFoundError",
  {
    missing: Schema.Literals(["design", "page", "variation", "comment"]),
    id: Schema.String,
  },
) {
  override get message(): string {
    return `No design ${this.missing} \`${this.id}\` exists. Read the design again for its current ids.`;
  }
}

export class DesignLimitError extends Schema.TaggedError<DesignLimitError>()("DesignLimitError", {
  limit: Schema.Literals(["variations", "comments", "pageBytes"]),
  max: Schema.Int,
}) {
  override get message(): string {
    return this.limit === "pageBytes"
      ? `A page's HTML and CSS with their images inlined must be at most ${this.max} bytes.`
      : `A design holds at most ${this.max} ${this.limit}.`;
  }
}

export class DesignStorageError extends Schema.TaggedError<DesignStorageError>()(
  "DesignStorageError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "The design could not be read or saved.";
  }
}

export const DesignError = Schema.Union([DesignNotFoundError, DesignLimitError, DesignStorageError]);
export type DesignError = typeof DesignError.Type;
