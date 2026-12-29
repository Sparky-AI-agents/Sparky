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
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const KIND_BY_EXTENSION: Readonly<Record<string, OrchestrationV2MadeKind>> = {
  mp4: "video",
  mov: "video",
  webm: "video",
  mkv: "video",
  avi: "video",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  mp3: "audio",
  wav: "audio",
  ogg: "audio",
  flac: "audio",
  m4a: "audio",
  exe: "app",
  msi: "app",
  dmg: "app",
  zip: "app",
  pdf: "document",
  docx: "document",
  pptx: "document",
  xlsx: "document",
  md: "document",
  html: "web",
};
const EXTENSIONS = Object.keys(KIND_BY_EXTENSION);

// Paths stop at whitespace, quotes, brackets and markup, so paths with spaces are not picked up.
const PATH_BODY = String.raw`[^\s"'<>|?*()\[\]{}\x60]+?`;
// A file ends at its extension. `x.mp4.zip` is a zip, and `x.mp4:12` or `x.mp4#L12` is a line link.
const PATH_END = String.raw`\.(?:${EXTENSIONS.join("|")})(?![A-Za-z0-9_]|\.[A-Za-z0-9_]|:\d|#L\d)`;
// A Windows drive path, or a POSIX path that does not sit inside a URL or another word.
const FILE_PATH = new RegExp(
  String.raw`(?<![A-Za-z0-9_])[A-Za-z]:[\\/]${PATH_BODY}${PATH_END}|(?<![\w.~/:])\/${PATH_BODY}${PATH_END}`,
  "gi",
);
// Every extension as an FTS phrase. Phrases of three or more characters use the trigram index.
const FILE_MATCH = EXTENSIONS.map((extension) => `".${extension}"`).join(" OR ");

/** The newest messages a page reads through the search index. */
const CANDIDATE_MESSAGE_LIMIT = 2_000;
/** Without the search index, how many of the newest messages are read instead. */
const SCAN_MESSAGE_LIMIT = 20_000;

/** The local result files a reply's text names, each with its kind. */
export function madeFilesIn(text: string) {
  const files: Array<{
    readonly key: string;
    readonly path: string;
    readonly kind: OrchestrationV2MadeKind;
  }> = [];
  for (const match of text.matchAll(FILE_PATH)) {
    const path = match[0];
    const kind = KIND_BY_EXTENSION[path.slice(path.lastIndexOf(".") + 1).toLowerCase()];
    if (kind === undefined) continue;
    files.push({ key: path.replaceAll("\\", "/"), path, kind });
  }
  return files;
}

const fileName = (path: string) => path.split(/[\\/]/).pop() || path;

// Subagents, side chats, workflow steps, delegated and departed threads show their results elsewhere.
// Archived and deleted rows are decided by their own columns below.
const LISTED_THREAD = `
  NOT (
    json_valid(threads.payload_json) IS 1
    AND (
      json_extract(threads.payload_json, '$.lineage.relationshipToParent') IS 'subagent'
      OR json_extract(threads.payload_json, '$.lineage.sideChat') IS 1
      OR json_extract(threads.payload_json, '$.lineage.workflowStep') IS 1
      OR json_type(threads.payload_json, '$.delegatedFrom') IS 'object'
      OR json_extract(threads.payload_json, '$.handoff.state') IS 'departed'
    )
  )
`;

const decodeArtifacts = Schema.decodeUnknownOption(Schema.Array(ThreadArtifact));

const parseArtifacts = (json: string | null) => {
  if (json === null) return [];
  try {
    return Option.getOrElse(decodeArtifacts(JSON.parse(json)), () => []);
  } catch {
    return [];
  }
};

/** The newest message rows that mention a result file, through the search index when this database has it. */
const candidateRowIds = Effect.fn("MadeItems.candidateRowIds")(function* (
  sql: SqlClient.SqlClient,
) {
  const index = yield* sql<{ readonly name: string }>`
    SELECT name FROM sqlite_master WHERE name = 'orchestration_v2_message_search'
  `;
  const rows =
    index.length > 0
      ? yield* sql<{ readonly rowid: number }>`
          SELECT rowid FROM orchestration_v2_message_search
          WHERE orchestration_v2_message_search MATCH ${FILE_MATCH}
          ORDER BY rowid DESC
          LIMIT ${CANDIDATE_MESSAGE_LIMIT}
        `
      : yield* sql<{ readonly rowid: number }>`
          SELECT rowid FROM orchestration_v2_projection_messages
          ORDER BY rowid DESC
          LIMIT ${SCAN_MESSAGE_LIMIT}
        `;
  return rows.map((row) => row.rowid);
});

/** Final assistant replies among the candidates, in chats that list their results. */
const finalReplies = Effect.fn("MadeItems.finalReplies")(function* (
  sql: SqlClient.SqlClient,
  rowids: ReadonlyArray<number>,
) {
  if (rowids.length === 0) return [];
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
    WHERE messages.rowid IN (SELECT value FROM json_each(${JSON.stringify(rowids)}))
      AND messages.role = 'assistant'
      AND messages.streaming = 0
      AND threads.deleted_at IS NULL
      AND ${sql.literal(LISTED_THREAD)}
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

/** Claude artifacts recorded on the listed threads. A subagent's copy is skipped; its parent lists it too. */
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
  WHERE threads.deleted_at IS NULL
    AND CASE WHEN json_valid(threads.payload_json) THEN json_array_length(threads.payload_json, '$.artifacts') END > 0
    AND ${sql.literal(LISTED_THREAD)}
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
  const replies = yield* finalReplies(sql, yield* candidateRowIds(sql));
  for (const reply of replies) {
    if (reply.text === null) continue;
    for (const file of madeFilesIn(reply.text)) {
      remember({
        key: file.key,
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
    for (const artifact of parseArtifacts(thread.artifacts)) {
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
  const offset = Number.parseInt(request.cursor ?? "0", 10);
  const start = Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
  const end = start + (request.limit ?? 30);
  return {
    items: matching.slice(start, end),
    nextCursor: end < matching.length ? String(end) : null,
  };
});
