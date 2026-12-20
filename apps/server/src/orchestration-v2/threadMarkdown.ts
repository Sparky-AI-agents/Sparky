import type { OrchestrationV2ThreadTranscript } from "@sparky/contracts";
import * as DateTime from "effect/DateTime";

import { scrubFeedbackText } from "../feedback/scrubFeedback.ts";

/** Tool output past this many characters is cut, and the file says so. */
export const TOOL_OUTPUT_MAX_CHARS = 2_000;

const FILE_NAME_TITLE_MAX_CHARS = 64;

// The scrubber caps its output at `maxChars`, which would cut an export. A redaction can also be
// longer than the text it replaces, so the cap is the largest length instead.
const scrub = (text: string): string => scrubFeedbackText(text, [], Number.MAX_SAFE_INTEGER).text;

const singleLine = (text: string): string => text.replaceAll(/\s+/gu, " ").trim();

/** A thread title as a file-name segment: letters, digits and a few marks, capped in length. */
export function threadFileNameTitle(title: string): string {
  const sanitized = singleLine(scrub(title)).replaceAll(/[^\p{L}\p{M}\p{N}._ -]/gu, "_");
  return Array.from(sanitized).slice(0, FILE_NAME_TITLE_MAX_CHARS).join("").trim() || "Thread";
}

const fenced = (body: string): string => {
  // A fence longer than any backtick run in the body keeps the body from closing it.
  const longestRun = Math.max(0, ...(body.match(/`+/gu) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return `${fence}\n${body.trimEnd()}\n${fence}`;
};

/** Scrubbed, then cut: a secret that straddles the cut is still redacted whole. */
const limitedOutput = (text: string): string => {
  const scrubbed = scrub(text);
  const chars = Array.from(scrubbed);
  if (chars.length <= TOOL_OUTPUT_MAX_CHARS) return scrubbed;
  return `${chars.slice(0, TOOL_OUTPUT_MAX_CHARS).join("")}\n[Output truncated: showing the first ${TOOL_OUTPUT_MAX_CHARS} of ${chars.length} characters.]`;
};

const jsonText = (value: unknown): string => JSON.stringify(value, null, 2) ?? String(value);

type TranscriptItem = OrchestrationV2ThreadTranscript["items"][number]["item"];

/** The Markdown for one timeline item, or null for items the export leaves out. */
function renderItem(item: TranscriptItem): string | null {
  switch (item.type) {
    case "user_message":
      return `## User\n\n${scrub(item.text)}`;
    case "assistant_message":
      return item.text === "" ? null : `## Assistant\n\n${scrub(item.text)}`;
    case "command_execution": {
      const output = item.output === undefined ? "" : `\n${limitedOutput(item.output)}`;
      return `### Command\n\n${fenced(`$ ${scrub(item.input)}${output}`)}`;
    }
    case "dynamic_tool": {
      const input = `Input:\n${limitedOutput(jsonText(item.input))}`;
      const output =
        item.output === undefined ? "" : `\n\nOutput:\n${limitedOutput(jsonText(item.output))}`;
      const name = item.toolName === null ? "unknown" : scrub(item.toolName);
      return `### Tool: ${name}\n\n${fenced(input + output)}`;
    }
    default:
      return null;
  }
}

/** The thread as one Markdown document: its title, its date, then each message and tool run. */
export function renderThreadMarkdown(
  transcript: Pick<OrchestrationV2ThreadTranscript, "title" | "updatedAt" | "items">,
): string {
  const blocks = [
    `# ${singleLine(scrub(transcript.title)) || "Untitled thread"}`,
    `Date: ${DateTime.formatIso(transcript.updatedAt)}`,
  ];
  for (const row of transcript.items) {
    const block = renderItem(row.item);
    if (block !== null) blocks.push(block);
  }
  return `${blocks.join("\n\n")}\n`;
}
