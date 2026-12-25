import { faviconUrlForOrigin } from "@sparky/shared/favicon";
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { extractTerminalLinks } from "~/terminal-links";

const LINK_ATTRIBUTE = "data-composer-link";
const linkPluginKey = new PluginKey("composer-links");
// Each inline leaf counts as one character, so a text offset is a document position minus one.
const LEAF_TEXT = " ";

function linkFavicon(href: string): HTMLElement {
  const wrapper = document.createElement("span");
  wrapper.contentEditable = "false";
  wrapper.setAttribute(LINK_ATTRIBUTE, href);
  wrapper.setAttribute("aria-hidden", "true");
  const src = faviconUrlForOrigin(href);
  if (src !== null) {
    const icon = document.createElement("img");
    icon.src = src;
    icon.alt = "";
    icon.draggable = false;
    icon.loading = "lazy";
    icon.className = "me-[0.2em] inline-block size-[14px] rounded-sm [vertical-align:-0.125em]";
    icon.addEventListener("error", () => icon.remove());
    wrapper.append(icon);
  }
  return wrapper;
}

function buildLinkDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  const codeMark = doc.type.schema.marks.code;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    const text = node.textBetween(0, node.content.size, undefined, LEAF_TEXT);
    if (!text.includes("://")) return false;
    for (const match of extractTerminalLinks(text)) {
      if (match.kind !== "url") continue;
      const from = pos + 1 + match.start;
      const to = pos + 1 + match.end;
      if (codeMark && doc.rangeHasMark(from, to, codeMark)) continue;
      const href = match.text;
      decorations.push(
        Decoration.widget(from, () => linkFavicon(href), {
          side: -1,
          ignoreSelection: true,
          key: `${LINK_ATTRIBUTE}-icon:${href}`,
        }),
        Decoration.inline(from, to, {
          class: "underline decoration-current/40 underline-offset-2",
          [LINK_ATTRIBUTE]: href,
        }),
      );
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

/** Decorates web links in the composer text. The text itself stays as typed. */
export const ComposerLinkExtension = Extension.create({
  name: "composer-link",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: linkPluginKey,
        state: {
          init: (_config, state) => buildLinkDecorations(state.doc),
          apply: (tr, decorations) =>
            tr.docChanged ? buildLinkDecorations(tr.doc) : decorations.map(tr.mapping, tr.doc),
        },
        props: {
          decorations: (state) => linkPluginKey.getState(state),
        },
      }),
    ];
  },
});

export function composerLinkHrefAt(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  return target.closest(`[${LINK_ATTRIBUTE}]`)?.getAttribute(LINK_ATTRIBUTE) ?? null;
}
