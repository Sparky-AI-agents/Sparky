import type { ScopedThreadRef } from "@sparky/contracts";
import { type M, useMessages, msg } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { saveFileExport } from "../lib/saveFileExport";
import { orchestrationEnvironment } from "../state/orchestration";
import { useAtomCommand } from "../state/use-atom-command";

/** Downloads one thread as a Markdown file, or asks where to save it on desktop. */
export function useExportThreadMarkdown(): (threadRef: ScopedThreadRef) => Promise<void> {
  const m = useMessages();
  const fetchMarkdown = useAtomCommand(orchestrationEnvironment.threadMarkdownExport);
  return async (threadRef) => {
    const result = await fetchMarkdown({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    });
    if (result._tag !== "Success") return;
    try {
      await saveFileExport({
        fileName: result.value.fileName,
        mimeType: "text/markdown;charset=utf-8",
        contents: result.value.markdown,
        encoding: "utf8",
      });
    } catch (error) {
      reportExportFailure(m, error);
    }
  };
}

export function reportExportFailure(m: M, error: unknown) {
  toastManager.add({
    type: "error",
    title: m(msg("Could not save the export")),
    description: error instanceof Error ? error.message : undefined,
  });
}
