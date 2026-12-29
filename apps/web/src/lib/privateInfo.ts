import { THREAD_FIND_BLOCK_TAGS } from "@sparky/shared/threadFindBlockTags";
import type { Element, ElementContent, Root, Text } from "hast";

// Every alternative starts at a token boundary, so a long run of word characters is scanned once.
const PRIVATE_INFO_PATTERN = new RegExp(
  [
    "(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}",
    // OpenAI and Anthropic (sk-), GitHub, AWS access key IDs and Slack.
    "(?<![A-Za-z0-9])(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,}|AKIA[0-9A-Z]{16}|xox[abposr]-[A-Za-z0-9-]{10,})",
    // JSON Web Tokens: three base64url parts, the first from a JSON header (eyJ).
    "(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}",
  ].join("|"),
  "g",
);

export type PrivateInfoRange = readonly [start: number, end: number];

/** Offsets of private details in `text`, in order. */
export function findPrivateInfoRanges(text: string): PrivateInfoRange[] {
  return Array.from(text.matchAll(PRIVATE_INFO_PATTERN), (match): PrivateInfoRange => [
    match.index,
    match.index + match[0].length,
  ]);
}

/**
 * Covered ranges within each part, as if the parts were one text. A key that formatting or
 * syntax highlighting split across parts is still found, and each part gets its share.
 */
export function privateInfoRangesByPart(parts: readonly string[]): PrivateInfoRange[][] {
  const ranges = findPrivateInfoRanges(parts.join(""));
  let offset = 0;
  return parts.map((part) => {
    const from = offset;
    const to = (offset += part.length);
    return ranges
      .filter(([start, end]) => end > from && start < to)
      .map(([start, end]) => [Math.max(start, from) - from, Math.min(end, to) - from] as const);
  });
}

/** `text` cut at the ranges, each piece marked covered or not. */
export function splitPrivateInfo(text: string, ranges: readonly PrivateInfoRange[]) {
  const pieces: Array<{ start: number; value: string; covered: boolean }> = [];
  let cursor = 0;
  const cut = (end: number, covered: boolean) => {
    if (end > cursor) pieces.push({ start: cursor, value: text.slice(cursor, end), covered });
    cursor = end;
  };
  for (const [start, end] of ranges) {
    cut(start, false);
    cut(end, true);
  }
  cut(text.length, false);
  return pieces;
}

/**
 * Wraps private details in a hast tree in `span.private-cover`, in place. Text is joined across
 * inline elements, so a key split by formatting or code tokens is covered, and separated at
 * blocks and line breaks.
 */
export function coverPrivateInfoInTree(root: Root | Element): void {
  const parts: string[] = [];
  const texts: Array<[part: number, text: Text, siblings: ElementContent[]]> = [];
  const collect = (parent: Root | Element) => {
    for (const child of parent.children) {
      if (child.type === "text") {
        texts.push([parts.length, child, parent.children as ElementContent[]]);
        parts.push(child.value);
      } else if (child.type === "element") {
        const block = THREAD_FIND_BLOCK_TAGS.has(child.tagName);
        if (block) parts.push("\n");
        collect(child);
        if (block) parts.push("\n");
      }
    }
  };
  collect(root);

  const rangesByPart = privateInfoRangesByPart(parts);
  for (const [part, text, siblings] of texts) {
    const ranges = rangesByPart[part] ?? [];
    if (ranges.length === 0) continue;
    siblings.splice(
      siblings.indexOf(text),
      1,
      ...splitPrivateInfo(text.value, ranges).map(({ value, covered }): ElementContent =>
        covered
          ? {
              type: "element",
              tagName: "span",
              properties: { className: ["private-cover"] },
              children: [{ type: "text", value }],
            }
          : { type: "text", value },
      ),
    );
  }
}
