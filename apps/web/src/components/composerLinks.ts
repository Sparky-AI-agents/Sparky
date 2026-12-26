import { faviconUrlForOrigin } from "@sparky/shared/favicon";
import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { extractTerminalLinks, isTerminalLinkActivation } from "~/terminal-links";

const LINK_ATTRIBUTE = "data-composer-link";
const linkPluginKey = new PluginKey("composer-links");

function linkFavicon(href: string): HTMLElement {
  const wrapper = document.createElement("span");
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
    // Each inline leaf counts as one character, so a text offset is a document position minus one.
    const text = node.textBetween(0, node.content.size, undefined, " ");
    if (!text.includes("://")) return false;
    for (const match of extractTerminalLinks(text)) {
      if (match.kind !== "url") continue;
      const from = pos + 1 + match.start;
      const to = pos + 1 + match.end;
      if (codeMark && doc.rangeHasMark(from, to, codeMark)) continue;
      decorations.push(
        Decoration.widget(from, () => linkFavicon(match.text), {
          side: -1,
          ignoreSelection: true,
          key: `${LINK_ATTRIBUTE}-icon:${match.text}`,
        }),
        Decoration.inline(from, to, {
          class: "underline decoration-current/40 underline-offset-2",
          [LINK_ATTRIBUTE]: match.text,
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

export function activatedComposerLinkHref(event: MouseEvent): string | null {
  if (!isTerminalLinkActivation(event) || !(event.target instanceof Element)) return null;
  return event.target.closest(`[${LINK_ATTRIBUTE}]`)?.getAttribute(LINK_ATTRIBUTE) ?? null;
}
