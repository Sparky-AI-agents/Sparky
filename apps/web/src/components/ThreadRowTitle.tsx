import { isCommanderThread } from "@sparky/client-runtime/state/thread-settled";
import type { EnvironmentThreadShell } from "@sparky/client-runtime/state/models";
import { markdownPreviewParts, type MarkdownPreviewPart } from "@sparky/shared/markdownPreviewText";

import { cn } from "~/lib/utils";

/** The visible text of `threadRowTitle`, with a Commander's last message drawn with its styles. */
export function ThreadRowTitle({ thread }: { thread: EnvironmentThreadShell }) {
  const message = isCommanderThread(thread) ? thread.source.latestVisibleMessage : null;
  return <MessageTitle message={message?.text ?? null} title={thread.title} />;
}

/** `message` with its styles, cut to `maxWords` plus "…" when set. Shows `title` when it has no text. */
export function MessageTitle({
  message,
  title,
  maxWords,
}: {
  message: string | null;
  title: string;
  maxWords?: number;
}) {
  const parts = message ? markdownPreviewParts(message) : [];
  const shown = maxWords === undefined ? parts : firstWords(parts, maxWords);
  if (shown.length === 0) return title;
  return (
    <span className="font-normal">
      {shown.map((part, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and hold no state
        <span key={index} className={partClassName(part)}>
          {part.text}
        </span>
      ))}
    </span>
  );
}

/** The first `maxWords` words across `parts`, keeping their styles, then "…" when more followed. */
function firstWords(parts: MarkdownPreviewPart[], maxWords: number): MarkdownPreviewPart[] {
  const words = [
    ...parts
      .map((part) => part.text)
      .join("")
      .matchAll(/\S+/g),
  ];
  const last = words.at(maxWords - 1);
  if (!last || words.length <= maxWords) return parts;
  const end = (last.index ?? 0) + last[0].length;
  const kept: MarkdownPreviewPart[] = [];
  let offset = 0;
  for (const part of parts) {
    if (offset >= end) break;
    kept.push({ ...part, text: part.text.slice(0, end - offset) });
    offset += part.text.length;
  }
  return [...kept, { text: "…" }];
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
