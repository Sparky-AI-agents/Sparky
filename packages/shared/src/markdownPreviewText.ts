// Markdown to one line of plain words, for list rows. A single linear pass over text that may be cut
// off anywhere, so it does not use the chat's markdown parser.

const FENCE = /^(`{3,}(?=[^`]*$)|~{3,})/;
const RULE = /^([-*_=])(?:[ \t]*\1){2,}$/;
const TABLE_RULE = /^[|: \t-]+$/;
const QUOTE = /^(?:>[ \t]*)+/;
const BLOCK_MARK = /^(?:#{1,6}(?:[ \t]+|$)|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)/;
const SPACE = /^\s?$/;
const WORD = /^[\p{L}\p{N}]$/u;
const ESCAPABLE = "*_~`[]#!";

export function markdownPreviewText(markdown: string): string {
  const blocks: string[] = [];
  let prose: string[] = [];
  const alts: string[] = [];
  let fence: string | null = null;
  const flushProse = () => {
    if (prose.length > 0) blocks.push(inlineText(prose.join(" "), alts));
    prose = [];
  };

  for (const rawLine of markdown.split("\n")) {
    let line = rawLine.trim();
    if (fence !== null) {
      if (line.startsWith(fence) && line === fence.charAt(0).repeat(line.length)) fence = null;
      else blocks.push(line);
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

  return collapse(blocks.join(" ")) || collapse(alts.join(" "));
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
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

/** Strips inline marks. Image alt text goes to `alts`, not into the result. */
function inlineText(text: string, alts: string[]): string {
  const brackets = pairs(text, "[", "]");
  const parens = pairs(text, "(", ")");
  const codeRuns = new Map<number, { starts: number[]; next: number }>();
  for (const match of text.matchAll(/`+/g)) {
    const runs = codeRuns.get(match[0].length);
    if (runs) runs.starts.push(match.index);
    else codeRuns.set(match[0].length, { starts: [match.index], next: 0 });
  }

  const parts: string[] = [];
  // Emphasis marks still waiting for a closer, by exact run.
  const openers = new Map<string, Array<{ part: number; cutOff: boolean }>>();
  // Where a link label ends, mapped to where the text resumes after its address.
  const addresses = new Map<number, number>();

  let index = 0;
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
      parts.push(text.charAt(index + 1));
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
        parts.push(text.slice(end, close));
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
          alts.push(text.slice(open + 1));
          break;
        }
        // A link cut off inside its label. `array[` is not one.
        if (before !== "" && !SPACE.test(before) && before !== "(") parts.push(char);
        index++;
        continue;
      }
      const hasAddress = text[close + 1] === "(";
      // No closing paren means the address was cut off, so the rest is half an address.
      const after = hasAddress ? (parens.get(close + 1) ?? text.length - 1) + 1 : close + 1;
      if (image && (hasAddress || after === text.length)) {
        alts.push(text.slice(open + 1, close));
        index = after;
      } else if (!image && hasAddress) {
        addresses.set(close, after);
        index++;
      } else {
        parts.push(char);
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
        parts.push(run);
        continue;
      }
      // Single marks and underscores never work inside a word: `2*3*4`, `snake_case_name`.
      const insideWordAllowed = run.length > 1 && char !== "_";
      const canClose = !SPACE.test(before) && (insideWordAllowed || !WORD.test(after));
      const canOpen = !SPACE.test(after) && (insideWordAllowed || !WORD.test(before));
      const waiting = openers.get(run);
      const opener = canClose ? waiting?.pop() : undefined;
      if (opener) {
        parts[opener.part] = "";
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
        parts.push(run);
        continue;
      }
      // The preview can end on a mark, or halfway through a closing `**`.
      const unclosed = [...openers].some(([mark, list]) => mark[0] === char && list.length > 0);
      if (!(after === "" && (cutOff || unclosed))) parts.push(run);
      continue;
    }

    parts.push(char);
    index++;
  }

  for (const list of openers.values()) {
    for (const opener of list) if (opener.cutOff) parts[opener.part] = "";
  }
  return parts.join("");
}
