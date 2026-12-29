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
  const ranges: PrivateInfoRange[] = [];
  for (const match of text.matchAll(PRIVATE_INFO_PATTERN)) {
    ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

/**
 * Covered ranges within each part, as if the parts were one text. A key that formatting or
 * syntax highlighting split across parts is still found, and each part gets its share.
 */
export function privateInfoRangesByPart(parts: readonly string[]): PrivateInfoRange[][] {
  const ranges = findPrivateInfoRanges(parts.join(""));
  const result: PrivateInfoRange[][] = [];
  let offset = 0;
  for (const part of parts) {
    const end = offset + part.length;
    const local: PrivateInfoRange[] = [];
    for (const [start, stop] of ranges) {
      if (stop <= offset || start >= end) continue;
      local.push([Math.max(start, offset) - offset, Math.min(stop, end) - offset]);
    }
    result.push(local);
    offset = end;
  }
  return result;
}

/** `text` cut at the ranges, each piece marked covered or not. */
export function splitPrivateInfo(
  text: string,
  ranges: readonly PrivateInfoRange[],
): Array<{ readonly value: string; readonly covered: boolean }> {
  const pieces: Array<{ value: string; covered: boolean }> = [];
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor) pieces.push({ value: text.slice(cursor, start), covered: false });
    pieces.push({ value: text.slice(start, end), covered: true });
    cursor = end;
  }
  if (cursor < text.length) pieces.push({ value: text.slice(cursor), covered: false });
  return pieces;
}

const coverElement = (value: string): Element => ({
  type: "element",
  tagName: "span",
  properties: { className: ["private-cover"] },
  children: [{ type: "text", value }],
});

/**
 * Wraps private details in a hast tree in `span.private-cover`, in place. Text in other
 * elements is found too, so a key inside a link or a code token is covered.
 */
export function coverPrivateInfoInTree(root: Root | Element): void {
  const texts: Text[] = [];
  const owners: Array<Root | Element> = [];
  const collect = (parent: Root | Element) => {
    for (const child of parent.children) {
      if (child.type === "text") {
        texts.push(child);
        owners.push(parent);
      } else if (child.type === "element") {
        collect(child);
      }
    }
  };
  collect(root);

  // Text in different parents is separated, so a match cannot run across blocks.
  const parts: string[] = [];
  const partIndex: number[] = [];
  texts.forEach((text, index) => {
    if (index > 0 && owners[index] !== owners[index - 1]) parts.push("\n");
    partIndex.push(parts.length);
    parts.push(text.value);
  });
  const rangesByPart = privateInfoRangesByPart(parts);

  const replacements = new Map<ElementContent, ElementContent[]>();
  texts.forEach((text, index) => {
    const ranges = rangesByPart[partIndex[index] ?? 0] ?? [];
    if (ranges.length === 0) return;
    replacements.set(
      text,
      splitPrivateInfo(text.value, ranges).map((piece): ElementContent =>
        piece.covered ? coverElement(piece.value) : { type: "text", value: piece.value },
      ),
    );
  });
  if (replacements.size === 0) return;

  for (const owner of new Set(owners)) {
    owner.children = owner.children.flatMap((child) =>
      child.type === "text" ? (replacements.get(child) ?? [child]) : [child],
    ) as typeof owner.children;
  }
}
