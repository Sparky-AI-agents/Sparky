import { isCommanderThread } from "@sparky/client-runtime/state/thread-settled";
import type { EnvironmentThreadShell } from "@sparky/client-runtime/state/models";
import { markdownPreviewParts, type MarkdownPreviewPart } from "@sparky/shared/markdownPreviewText";

import { cn } from "~/lib/utils";

/** The visible text of `threadRowTitle`, with a Commander's last message drawn with its styles. */
export function ThreadRowTitle({ thread }: { thread: EnvironmentThreadShell }) {
  const message = isCommanderThread(thread) ? thread.source.latestVisibleMessage : null;
  const parts = message ? markdownPreviewParts(message.text) : [];
  if (parts.length === 0) return thread.title;
  return (
    <span className="font-normal">
      {parts.map((part, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and hold no state
        <span key={index} className={partClassName(part)}>
          {part.text}
        </span>
      ))}
    </span>
  );
}

function partClassName(part: MarkdownPreviewPart) {
  return cn(
    part.bold && "font-bold",
    part.italic && "italic",
    part.strike && "line-through",
    // The monospace font must not make the line taller.
    part.code && "font-mono leading-none",
    part.link && "text-info-foreground",
  );
}
