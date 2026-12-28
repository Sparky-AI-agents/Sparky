// Markdown to one line of words and their styles, for list rows. A single pass over text that may
// be cut off anywhere, so it does not use the chat's markdown parser.

const FENCE = /^(`{3,}(?=[^`]*$)|~{3,})/;
const RULE = /^([-*_=])(?:[ \t]*\1){2,}$/;
const TABLE_RULE = /^[|: \t-]+$/;
const QUOTE = /^(?:>[ \t]*)+/;
const BLOCK_MARK = /^(?:#{1,6}(?:[ \t]+|$)|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)/;
const SPACE = /^\s?$/;
const WORD = /^[\p{L}\p{N}]$/u;
const ESCAPABLE = "*_~`[]#!";

export interface MarkdownPreviewPart {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  link?: boolean;
}

export function markdownPreviewParts(markdown: string): MarkdownPreviewPart[] {
  const blocks: MarkdownPreviewPart[][] = [];
  let prose: string[] = [];
  let fence: string | null = null;
  const flushProse = () => {
    if (prose.length > 0) blocks.push(inlineParts(prose.join(" ")));
    prose = [];
  };

  for (const rawLine of markdown.split("\n")) {
    let line = rawLine.trim();
    if (fence !== null) {
      if (line.startsWith(fence) && line === fence.charAt(0).repeat(line.length)) fence = null;
      else blocks.push([{ text: line, code: true }]);
      continue;
    }
    line = line.replace(QUOTE, "");
    const opening = FENCE.exec(line)?.[1];
    if (opening !== undefined) {
      flushProse();
      fence = opening;
      continue;
    }
    if (RULE.test(line) || (line.includes("|") && line.includes("-") && TABLE_RULE.test(line))) {
      continue;
    }
    line = line.replace(BLOCK_MARK, "");
    if (line.startsWith("|")) line = line.replaceAll("|", " ");
    prose.push(line);
  }
  flushProse();

  return oneLine(blocks);
}

export function markdownPreviewText(markdown: string): string {
  return markdownPreviewParts(markdown)
    .map((part) => part.text)
    .join("");
}

/** Joins the blocks with spaces, collapses whitespace, and merges neighbors that look alike. */
function oneLine(blocks: MarkdownPreviewPart[][]): MarkdownPreviewPart[] {
  const line: MarkdownPreviewPart[] = [];
  let spaced = true;
  for (const [blockIndex, block] of blocks.entries()) {
    for (const part of blockIndex > 0 ? [{ text: " " }, ...block] : block) {
      let text = part.text.replace(/\s+/g, " ");
      if (spaced && text.startsWith(" ")) text = text.slice(1);
      if (text === "") continue;
      spaced = text.endsWith(" ");
      const last = line.at(-1);
      if (last && sameStyle(last, part)) last.text += text;
      else line.push({ ...part, text });
    }
  }
  const last = line.at(-1);
  if (last) {
    last.text = last.text.trimEnd();
    if (last.text === "") line.pop();
  }
  return line;
}

function sameStyle(a: MarkdownPreviewPart, b: MarkdownPreviewPart): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.strike === b.strike &&
    a.code === b.code &&
    a.link === b.link
  );
}

/** Styles everything after an emphasis mark and removes the mark. */
function emphasize(parts: MarkdownPreviewPart[], mark: number, run: string): void {
  parts[mark]!.text = "";
  for (let index = mark + 1; index < parts.length; index++) {
    const part = parts[index]!;
    if (run.startsWith("~")) part.strike = true;
    else {
      if (run.length > 1) part.bold = true;
      if (run.length !== 2) part.italic = true;
    }
  }
}

/** Index of the closing character for every matched opening one. */
function pairs(text: string, open: string, close: string): Map<number, number> {
  const matches = new Map<number, number>();
  const openings: number[] = [];
  for (let index = 0; index < text.length; index++) {
    if (text[index] === "\\") index++;
    else if (text[index] === open) openings.push(index);
    else if (text[index] === close) {
      const start = openings.pop();
      if (start !== undefined) matches.set(start, index);
    }
  }
  return matches;
}

/** Turns inline marks into styles. A link or image keeps only its label or alt text. */
function inlineParts(text: string): MarkdownPreviewPart[] {
  const brackets = pairs(text, "[", "]");
  const parens = pairs(text, "(", ")");
  const codeRuns = new Map<number, { starts: number[]; next: number }>();
  for (const match of text.matchAll(/`+/g)) {
    const runs = codeRuns.get(match[0].length);
    if (runs) runs.starts.push(match.index);
    else codeRuns.set(match[0].length, { starts: [match.index], next: 0 });
  }

  const parts: MarkdownPreviewPart[] = [];
  // Emphasis marks still waiting for a closer, by exact run.
  const openers = new Map<string, Array<{ part: number; cutOff: boolean }>>();
  // Where a link label ends, mapped to where the text resumes after its address.
  const addresses = new Map<number, number>();
  let linkEnd = 0;

  let index = 0;
  const push = (value: string, style?: "code" | "link") => {
    const part: MarkdownPreviewPart = { text: value };
    if (style) part[style] = true;
    if (index < linkEnd) part.link = true;
    parts.push(part);
  };
  while (index < text.length) {
    const resume = addresses.get(index);
    if (resume !== undefined) {
      index = resume;
      continue;
    }
    const char = text.charAt(index);
    const before = text.charAt(index - 1);

    // Any other backslash stays: it is part of a path such as `C:\path`.
    if (char === "\\" && index + 1 < text.length && ESCAPABLE.includes(text.charAt(index + 1))) {
      push(text.charAt(index + 1));
      index += 2;
      continue;
    }

    if (char === "`") {
      let end = index + 1;
      while (text[end] === "`") end++;
      const length = end - index;
      const runs = codeRuns.get(length);
      while (runs && runs.next < runs.starts.length && runs.starts[runs.next]! < end) runs.next++;
      const close = runs?.starts[runs.next];
      // An unmatched run is one the preview cut off, so only the mark goes.
      if (close === undefined) index = end;
      else {
        push(text.slice(end, close), "code");
        index = close + length;
      }
      continue;
    }

    const image = char === "!" && text[index + 1] === "[";
    if (image || char === "[") {
      const open = image ? index + 1 : index;
      const close = brackets.get(open);
      if (close === undefined) {
        if (image) {
          push(text.slice(open + 1), "link");
          break;
        }
        // A link cut off inside its label. `array[` is not one.
        if (before !== "" && !SPACE.test(before) && before !== "(") push(char);
        index++;
        continue;
      }
      const hasAddress = text[close + 1] === "(";
      // No closing paren means the address was cut off, so the rest is half an address.
      const after = hasAddress ? (parens.get(close + 1) ?? text.length - 1) + 1 : close + 1;
      if (image && (hasAddress || after === text.length)) {
        push(text.slice(open + 1, close), "link");
        index = after;
      } else if (!image && hasAddress) {
        addresses.set(close, after);
        linkEnd = Math.max(linkEnd, close);
        index++;
      } else {
        push(char);
        index++;
      }
      continue;
    }

    if (char === "*" || char === "_" || char === "~") {
      let end = index + 1;
      while (text[end] === char) end++;
      const run = text.slice(index, end);
      const after = text.charAt(end);
      index = end;
      // `~` alone means "about", and `src/**/*.ts` is a path.
      if (run === "~" || ("/.".includes(before) && "/.".includes(after))) {
        push(run);
        continue;
      }
      // Single marks and underscores never work inside a word: `2*3*4`, `snake_case_name`.
      const insideWordAllowed = run.length > 1 && char !== "_";
      const canClose = !SPACE.test(before) && (insideWordAllowed || !WORD.test(after));
      const canOpen = !SPACE.test(after) && (insideWordAllowed || !WORD.test(before));
      const waiting = openers.get(run);
      const opener = canClose ? waiting?.pop() : undefined;
      if (opener) {
        emphasize(parts, opener.part, run);
        continue;
      }
      const cutOff =
        run.length > 1 &&
        (SPACE.test(before) || before === "(") &&
        (after === "" || WORD.test(after) || after === "[" || after === "`" || after === '"');
      if (canOpen) {
        const entry = { part: parts.length, cutOff };
        if (waiting) waiting.push(entry);
        else openers.set(run, [entry]);
        push(run);
        continue;
      }
      // The preview can end on a mark, or halfway through a closing `**`.
      const unclosed = [...openers].some(([mark, list]) => mark[0] === char && list.length > 0);
      if (!(after === "" && (cutOff || unclosed))) push(run);
      continue;
    }

    push(char);
    index++;
  }

  // A mark still open here was cut off with its closer, so its style runs to the end.
  for (const [run, list] of openers) {
    for (const opener of list) if (opener.cutOff) emphasize(parts, opener.part, run);
  }
  return parts;
}
