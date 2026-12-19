import type {
  ThreadExportCount,
  ThreadId,
  ThreadMarkdownExport,
  ThreadsZipExport,
} from "@sparky/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import JSZip from "jszip";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import { renderThreadMarkdown, threadFileNameTitle } from "./threadMarkdown.ts";

// Each transcript read holds a SQLite reader, so an export reads a few at a time.
const EXPORT_CONCURRENCY = 2;

/** Thread exports, as service methods so MCP tools and scheduled tasks can reach them too. */
export class ThreadExportService extends Context.Service<
  ThreadExportService,
  {
    readonly markdownForThread: (
      threadId: ThreadId,
    ) => Effect.Effect<
      ThreadMarkdownExport,
      ThreadManagementService.ThreadTranscriptError,
      ServerEnvironment.ServerEnvironmentIdentity
    >;
    /** The threads `zipThreads` includes: the active user-facing ones. */
    readonly countThreads: () => Effect.Effect<
      ThreadExportCount,
      ThreadManagementService.ThreadManagementError
    >;
    readonly zipThreads: () => Effect.Effect<
      ThreadsZipExport,
      ThreadManagementService.ThreadTranscriptError | ThreadManagementService.ThreadManagementError,
      ServerEnvironment.ServerEnvironmentIdentity
    >;
  }
>()("sparky/orchestration-v2/ThreadExportService") {}

const make = Effect.gen(function* () {
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;

  const listThreads = () => threadManagement.listProjectThreads({ includeSubagents: false });

  const markdownForThread = Effect.fn("ThreadExportService.markdownForThread")(function* (
    threadId: ThreadId,
  ) {
    const transcript = yield* threadManagement.getThreadTranscript(threadId);
    return {
      fileName: `${threadFileNameTitle(transcript.title)}.md`,
      markdown: renderThreadMarkdown(transcript),
    };
  });

  const countThreads = Effect.fn("ThreadExportService.countThreads")(function* () {
    return { threadCount: (yield* listThreads()).length };
  });

  const zipThreads = Effect.fn("ThreadExportService.zipThreads")(function* () {
    const threads = yield* listThreads();
    const exported = yield* Effect.forEach(
      threads,
      (thread) =>
        markdownForThread(thread.id).pipe(Effect.map((file) => ({ threadId: thread.id, ...file }))),
      { concurrency: EXPORT_CONCURRENCY },
    );
    const zip = new JSZip();
    for (const { threadId, fileName, markdown } of exported) {
      zip.file(`${threadId}-${fileName}`, markdown);
    }
    const bytes = yield* Effect.promise(() =>
      zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }),
    );
    const today = DateTime.formatIso(yield* DateTime.now).slice(0, 10);
    return {
      fileName: `sparky-threads-${today}.zip`,
      zipBase64: Buffer.from(bytes).toString("base64"),
    };
  });

  return ThreadExportService.of({ markdownForThread, countThreads, zipThreads });
});

export const layer = Layer.effect(ThreadExportService, make);
