import * as Schema from "effect/Schema";

/** One thread as a Markdown document. Secret-shaped text is already redacted. */
export const ThreadMarkdownExport = Schema.Struct({
  fileName: Schema.String,
  markdown: Schema.String,
});
export type ThreadMarkdownExport = typeof ThreadMarkdownExport.Type;

/** Every listed thread as one Markdown file each, zipped and base64-encoded. */
export const ThreadsZipExport = Schema.Struct({
  fileName: Schema.String,
  zipBase64: Schema.String,
});
export type ThreadsZipExport = typeof ThreadsZipExport.Type;

export const ThreadExportCount = Schema.Struct({
  threadCount: Schema.Number,
});
export type ThreadExportCount = typeof ThreadExportCount.Type;
