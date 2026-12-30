import * as Schema from "effect/Schema";

/** Saved styles: looks an agent wrote down so another chat can reproduce them. */
export const SAVED_STYLE_LIMITS = {
  nameChars: 60,
  descriptionChars: 200,
  directionsChars: 8_000,
  pictures: 4,
  pictureBytes: 2 * 1024 * 1024,
  styles: 100,
} as const;

/** Names a file on disk, so it holds no separators or dots. */
export const SavedStyleId = Schema.String.check(Schema.isPattern(/^[a-z0-9_-]{1,80}$/));

export const SavedStyleSummary = Schema.Struct({
  id: SavedStyleId,
  name: Schema.String,
  description: Schema.String,
});
export type SavedStyleSummary = typeof SavedStyleSummary.Type;

export const SavedStyle = Schema.Struct({
  ...SavedStyleSummary.fields,
  directions: Schema.String,
  /** Absolute paths of the reference pictures on the environment's machine. */
  pictures: Schema.Array(Schema.String),
});
export type SavedStyle = typeof SavedStyle.Type;

export const SavedStylesListResult = Schema.Struct({ styles: Schema.Array(SavedStyleSummary) });
export type SavedStylesListResult = typeof SavedStylesListResult.Type;

export const SavedStyleDeleteInput = Schema.Struct({ id: SavedStyleId });
export type SavedStyleDeleteInput = typeof SavedStyleDeleteInput.Type;

export const SavedStyleDeleteResult = Schema.Struct({ deleted: Schema.Boolean });
export type SavedStyleDeleteResult = typeof SavedStyleDeleteResult.Type;

export class SavedStyleError extends Schema.TaggedError<SavedStyleError>()("SavedStyleError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
