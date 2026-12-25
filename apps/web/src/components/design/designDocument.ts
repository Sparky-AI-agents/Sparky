export interface FrameRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FrameElement {
  readonly path: string;
  readonly label: string;
  readonly rect: FrameRect;
}

export type FrameRequest =
  | { readonly type: "hit"; readonly id: number; readonly x: number; readonly y: number }
  | { readonly type: "rects"; readonly paths: ReadonlyArray<string> };

export type FrameReply =
  | { readonly type: "ready" }
  | { readonly type: "hit"; readonly id: number; readonly hit: FrameElement | null }
  | {
      readonly type: "rects";
      readonly paths: ReadonlyArray<string>;
      readonly rects: ReadonlyArray<FrameRect | null>;
    };

// The only script in the frame. It runs in an opaque origin and answers questions about layout.
const PICKER = `
(() => {
  const only = (selector) => document.querySelectorAll(selector).length === 1;
  const rectOf = (node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x, y, width, height };
  };
  const pathOf = (element) => {
    const parts = [];
    let node = element;
    for (; node && node !== document.body; node = node.parentElement) {
      if (node.id && only("#" + CSS.escape(node.id))) {
        parts.unshift("#" + CSS.escape(node.id));
        return parts.join(" > ");
      }
      let index = 1;
      for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.localName === node.localName) index += 1;
      }
      parts.unshift(CSS.escape(node.localName) + ":nth-of-type(" + index + ")");
    }
    parts.unshift("body");
    return parts.join(" > ");
  };
  const labelOf = (element) => {
    const text = (element.getAttribute("aria-label") || element.getAttribute("alt") || element.textContent || "")
      .replace(/\\s+/g, " ")
      .trim()
      .slice(0, 60);
    return (text ? element.localName + ' "' + text + '"' : element.localName).slice(0, 200);
  };
  const find = (path) => {
    try {
      return document.querySelector(path);
    } catch {
      return null;
    }
  };
  const reply = (message) => parent.postMessage({ sparkyDesign: true, ...message }, "*");
  addEventListener("message", ({ source, data }) => {
    if (source !== parent || !data || data.sparkyDesign !== true) return;
    if (data.type === "rects") {
      const rects = data.paths.map((path) => {
        const node = find(path);
        return node ? rectOf(node) : null;
      });
      reply({ type: "rects", paths: data.paths, rects });
    } else if (data.type === "hit") {
      const element = document.elementFromPoint(data.x, data.y);
      const path = element && element !== document.body && element !== document.documentElement ? pathOf(element) : null;
      const hit = path && path.length <= 2000 ? { path, label: labelOf(element), rect: rectOf(element) } : null;
      reply({ type: "hit", id: data.id, hit });
    }
  });
  addEventListener("load", () => reply({ type: "ready" }));
  addEventListener("resize", () => reply({ type: "ready" }));
})();
`;

const REMOVED_ELEMENTS =
  "script, meta[http-equiv], base, link, iframe, frame, object, embed, template";

/**
 * The frame's document: the page without its own scripts, under a policy that only lets the picker
 * run. The policy is what enforces that; removing elements also stops a refresh from navigating.
 */
export function designDocument(html: string, css: string, nonce: string): string {
  const page = new DOMParser().parseFromString(html, "text/html");
  for (const element of page.querySelectorAll(REMOVED_ELEMENTS)) element.remove();

  const policy = page.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    "img-src data: https:",
    "font-src data:",
    `script-src 'nonce-${nonce}'`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  const charset = page.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  page.head.prepend(charset, policy);

  const styles = page.createElement("style");
  // A frame clips what overflows it, as a design tool's frame does.
  styles.textContent = `${css.replaceAll(/<\/style/gi, "<\\/style")}\nhtml{overflow:hidden!important}`;
  page.head.append(styles);

  const picker = page.createElement("script");
  picker.setAttribute("nonce", nonce);
  picker.textContent = PICKER;
  page.body.append(picker);

  return `<!doctype html>${page.documentElement.outerHTML}`;
}
