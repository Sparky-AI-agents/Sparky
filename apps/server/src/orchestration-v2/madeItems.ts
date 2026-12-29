/**
 * The "Made for you" page: result files a chat's final reply showed, and the Claude artifacts a
 * chat published. Read from stored messages when the page opens; nothing is written and the disk is
 * never scanned. Paths and titles come from model output, so they are only handed back as text.
 * Opening a file goes through the asset route, which decides what may be read.
 *
 * @module orchestration-v2/madeItems
 */
import {
  ThreadArtifact,
  type OrchestrationV2MadeKind,
  type OrchestrationV2ListMadeItemsInput,
  type OrchestrationV2MadeItem,
  type ThreadId,
} from "@sparky/contracts";
import {
  extractInlineCodeSpans,
  inlineCodeFilePathCandidate,
  markdownLinkDestinationScanner,
  parseMarkdownFileLink,
} from "@sparky/shared/markdownLinks";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import { secondaryThreadCondition } from "./messageSearchIndex.ts";

const KIND_BY_EXTENSION = new Map(
  Object.entries({
    video: "mp4 mov webm mkv avi",
    image: "png jpg jpeg gif webp",
    audio: "mp3 wav ogg flac m4a",
    app: "exe msi dmg zip",
    document: "pdf docx pptx xlsx md",
    web: "html",
  }).flatMap(([kind, extensions]) =>
    extensions.split(" ").map((extension) => [extension, kind as OrchestrationV2MadeKind] as const),
  ),
);
const EXTENSIONS = [...KIND_BY_EXTENSION.keys()];

// In plain text a path stops at whitespace, quotes, brackets and markup.
const PATH_BODY = String.raw`[^\s"'<>|?*()\[\]{}\x60]+?`;
// A file ends at its extension. `x.mp4.zip` is a zip, and `x.mp4:12` or `x.mp4#L12` is a line link.
const PATH_END = String.raw`\.(?:${EXTENSIONS.join("|")})(?![A-Za-z0-9_]|\.[A-Za-z0-9_]|:\d|#L\d)`;
// A Windows drive path, or a POSIX path that does not sit inside a URL or another word.
const FILE_PATH = new RegExp(
  String.raw`(?<![A-Za-z0-9_])[A-Za-z]:[\\/]${PATH_BODY}${PATH_END}|(?<![\w.~/:])\/${PATH_BODY}${PATH_END}`,
  "gi",
);
// Absolute and on this machine: opening a `//host` path would reach over the network.
const LOCAL_PATH = /^(?:[A-Za-z]:[\\/]|\/(?![\\/]))/;
// Every extension as an FTS phrase. Phrases of three or more characters use the trigram index.
const FILE_MATCH = EXTENSIONS.map((extension) => `".${extension}"`).join(" OR ");

/** How many of the newest messages, and of the newest threads, one page reads. */
const MESSAGE_LIMIT = 2_000;
const THREAD_LIMIT = 1_000;

/**
 * The local result files a reply's text names. Link targets and inline code may hold spaces;
 * plain text may not, since nothing says where such a path ends.
 */
function madeFilesIn(text: string) {
  const files: Array<{ readonly path: string; readonly kind: OrchestrationV2MadeKind }> = [];
  const add = (path: string) => {
    const kind = KIND_BY_EXTENSION.get(path.slice(path.lastIndexOf(".") + 1).toLowerCase());
    if (kind === undefined || !LOCAL_PATH.test(path)) return false;
    files.push({ path, kind });
    return true;
  };
  // Link targets already read are cut out, so their `%20` spelling is not read again as plain text.
  const scanDestination = markdownLinkDestinationScanner(text);
  let rest = "";
  let copied = 0;
  for (const match of text.matchAll(/\]\(/g)) {
    const found = scanDestination(match.index + 1);
    if (found === null || found.hrefStart < copied) continue;
    const link = parseMarkdownFileLink(text.slice(found.hrefStart, found.hrefEnd));
    if (link === null || link.line !== undefined || !add(link.path)) continue;
    rest += `${text.slice(copied, found.hrefStart)} `;
    copied = found.hrefEnd;
  }
  rest += text.slice(copied);
  for (const span of extractInlineCodeSpans(rest)) {
    const path = inlineCodeFilePathCandidate(span);
    if (path !== null && add(path) && span.includes(" ")) rest = rest.replaceAll(span, " ");
  }
  for (const match of rest.matchAll(FILE_PATH)) add(match[0]);
  return files;
}

const fileName = (path: string) => path.split(/[\\/]/).pop() || path;

const decodeArtifacts = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ThreadArtifact)),
);

/** Final assistant replies among the newest messages that mention a result file. */
const finalReplies = Effect.fn("MadeItems.finalReplies")(function* (sql: SqlClient.SqlClient) {
  const index = yield* sql`
    SELECT 1 FROM sqlite_master WHERE name = 'orchestration_v2_message_search'
  `;
  // The search index leaves archived chats out, so theirs are found through the thread index.
  const candidates = yield* sql<{ readonly rowid: number }>`
    ${
      index.length > 0
        ? sql`
            SELECT rowid FROM (
              SELECT rowid FROM orchestration_v2_message_search
              WHERE orchestration_v2_message_search MATCH ${FILE_MATCH}
              ORDER BY rowid DESC
              LIMIT ${MESSAGE_LIMIT}
            )
            UNION
            SELECT rowid FROM (
              SELECT rowid FROM orchestration_v2_projection_messages
              WHERE thread_id IN (
                SELECT thread_id FROM orchestration_v2_projection_threads
                WHERE deleted_at IS NULL AND archived_at IS NOT NULL
                ORDER BY archived_at DESC
                LIMIT ${THREAD_LIMIT}
              )
              ORDER BY +rowid DESC
              LIMIT ${MESSAGE_LIMIT}
            )
          `
        : sql`
            SELECT rowid FROM orchestration_v2_projection_messages
            ORDER BY rowid DESC
            LIMIT ${MESSAGE_LIMIT}
          `
    }
  `;
  return yield* sql<{
    readonly threadId: ThreadId;
    readonly threadTitle: string;
    readonly createdAt: string;
    readonly text: string | null;
  }>`
    SELECT
      messages.thread_id AS "threadId",
      threads.title AS "threadTitle",
      messages.created_at AS "createdAt",
      CASE WHEN json_valid(messages.payload_json) THEN json_extract(messages.payload_json, '$.text') END AS text
    FROM orchestration_v2_projection_messages AS messages
    INNER JOIN orchestration_v2_projection_threads AS threads
      ON threads.thread_id = messages.thread_id
    WHERE messages.rowid IN (SELECT value FROM json_each(${JSON.stringify(candidates.map((row) => row.rowid))}))
      AND messages.role = 'assistant'
      AND messages.streaming = 0
      AND threads.deleted_at IS NULL
      AND NOT ${secondaryThreadCondition(sql)}
      -- A reply is final when no later reply of its run follows it. The run index serves this.
      AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_messages AS later
        WHERE later.run_id = messages.run_id
          AND later.role = 'assistant'
          AND later.streaming = 0
          AND later.created_at > messages.created_at
      )
  `;
});

/**
 * Claude artifacts recorded on the newest threads. A subagent's copy is skipped; its parent lists
 * it too. The inner query reads no payload, which bounds how many are parsed.
 */
const artifactThreads = (sql: SqlClient.SqlClient) => sql<{
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly artifacts: string | null;
}>`
  SELECT
    threads.thread_id AS "threadId",
    threads.title AS "threadTitle",
    CASE WHEN json_valid(threads.payload_json) THEN json_extract(threads.payload_json, '$.artifacts') END AS artifacts
  FROM orchestration_v2_projection_threads AS threads
  WHERE threads.rowid IN (
      SELECT rowid FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL
      ORDER BY updated_at DESC
      LIMIT ${THREAD_LIMIT}
    )
    AND CASE WHEN json_valid(threads.payload_json) THEN json_array_length(threads.payload_json, '$.artifacts') END > 0
    AND NOT ${secondaryThreadCondition(sql)}
`;

export const listMadeItems = Effect.fn("MadeItems.list")(function* (input: {
  readonly sql: SqlClient.SqlClient;
  readonly request: OrchestrationV2ListMadeItemsInput;
}) {
  const { sql, request } = input;
  const items = new Map<string, OrchestrationV2MadeItem>();
  // One item per file or artifact: the latest mention wins, so its date and chat are the ones shown.
  const remember = (item: OrchestrationV2MadeItem) => {
    const known = items.get(item.key);
    if (known === undefined || Date.parse(known.updatedAt) < Date.parse(item.updatedAt)) {
      items.set(item.key, item);
    }
  };
  for (const reply of yield* finalReplies(sql)) {
    if (reply.text === null) continue;
    for (const file of madeFilesIn(reply.text)) {
      remember({
        key: file.path.replaceAll("\\", "/"),
        kind: file.kind,
        source: "file",
        title: fileName(file.path),
        location: file.path,
        threadId: reply.threadId,
        threadTitle: reply.threadTitle,
        updatedAt: reply.createdAt,
      });
    }
  }
  for (const thread of yield* artifactThreads(sql)) {
    for (const artifact of Option.getOrElse(decodeArtifacts(thread.artifacts), () => [])) {
      remember({
        key: `artifact:${artifact.artifactId}`,
        kind: "web",
        source: "artifact",
        title: artifact.title,
        location: artifact.url,
        threadId: thread.threadId,
        threadTitle: thread.threadTitle,
        updatedAt: artifact.updatedAt,
      });
    }
  }
  const query = request.query?.trim().toLowerCase() ?? "";
  const kind = request.kind ?? "all";
  const matching = [...items.values()]
    .filter((item) => kind === "all" || item.kind === kind)
    .filter(
      (item) =>
        query === "" ||
        item.title.toLowerCase().includes(query) ||
        item.location.toLowerCase().includes(query) ||
        item.threadTitle.toLowerCase().includes(query),
    )
    .toSorted(
      (left, right) =>
        Date.parse(right.updatedAt) - Date.parse(left.updatedAt) ||
        left.key.localeCompare(right.key),
    );
  const start = Math.max(0, Number.parseInt(request.cursor ?? "0", 10) || 0);
  const end = start + (request.limit ?? 30);
  return {
    items: matching.slice(start, end),
    nextCursor: end < matching.length ? String(end) : null,
  };
});
