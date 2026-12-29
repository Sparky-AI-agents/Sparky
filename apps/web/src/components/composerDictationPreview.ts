import { resolveTranscriptPlacement } from "@sparky/client-runtime/voice-input";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

import { flatToPm, markdownToFlat, serializeEditorDoc } from "~/composer-rich-text-doc";
import { composerTextDirections } from "~/composer-text-direction";
import type { DictationPreview, DictationPreviewSource } from "~/speech/voiceInputSession";
import { textDirection } from "~/textDirection";

function previewElement(settled: string, tentative: string): HTMLElement {
  const root = document.createElement("span");
  root.dataset.dictationPreview = "";
  root.ariaHidden = "true";
  root.className = "pointer-events-none select-none";
  const unsettled = document.createElement("span");
  unsettled.className = "text-muted-foreground";
  unsettled.textContent = tentative;
  root.append(settled, unsettled);
  return root;
}

function previewDecorations(doc: ProseMirrorNode, preview: DictationPreview) {
  const { committed, tentative } = preview.text;
  const text = (committed + tentative).trim();
  if (!text) return { decorations: DecorationSet.empty, from: 0, to: 0 };
  const map = serializeEditorDoc(doc);
  const { start, end, insertion } = resolveTranscriptPlacement(
    preview.draft,
    map.value,
    text,
    preview.locale,
  );
  const position = (offset: number) => flatToPm(map, markdownToFlat(map, offset));
  const from = position(start);
  const to = position(end);
  // The insertion may add a space on either side of the words.
  const settled = insertion.indexOf(text) + Math.min(committed.trimStart().length, text.length);
  const decorations = [
    Decoration.widget(
      to,
      () => previewElement(insertion.slice(0, settled), insertion.slice(settled)),
      { side: 1, key: `dictation:${settled}:${insertion}` },
    ),
  ];
  // Text selected when recording began is what the transcript will replace.
  if (from < to) {
    decorations.push(Decoration.inline(from, to, { class: "line-through opacity-50" }));
  }
  // A line with no letters of its own takes its direction from the spoken words.
  const $to = doc.resolve(to);
  if ($to.depth > 0 && !composerTextDirections(doc).blocks[$to.index(0)]) {
    const dir = textDirection(text);
    if (dir) decorations.push(Decoration.node($to.before(1), $to.after(1), { dir }));
  }
  return { decorations: DecorationSet.create(doc, decorations), from, to };
}

/** Scrolls only the editor's own box, to keep the newest words in sight. */
function revealPreview(view: EditorView): void {
  const rects = view.dom.querySelector("[data-dictation-preview]")?.getClientRects();
  const last = rects?.[rects.length - 1];
  if (!last) return;
  const overflow = last.bottom - view.dom.getBoundingClientRect().bottom;
  if (overflow > 0) view.dom.scrollTop += overflow;
}

/**
 * Draws the live transcript as view decorations, so it never reaches the document, its undo
 * history, the clipboard or the saved draft. Returns the cleanup that removes it.
 */
export function showDictationPreview(view: EditorView, source: DictationPreviewSource): () => void {
  let shown: DictationPreview | null = null;
  let drawn: ({ doc: ProseMirrorNode } & ReturnType<typeof previewDecorations>) | null = null;
  const draw = (doc: ProseMirrorNode, preview: DictationPreview) => {
    if (drawn?.doc !== doc) drawn = { doc, ...previewDecorations(doc, preview) };
    return drawn;
  };
  view.setProps({ decorations: ({ doc }) => (shown ? draw(doc, shown).decorations : null) });
  const update = () => {
    const next = source.read();
    // Microphone levels notify here too; only new words redraw.
    if (next?.text === shown?.text && next?.draft === shown?.draft) return;
    // Redrawing beside an input method's marked text can end its composition.
    if (next && view.composing) return;
    shown = next;
    drawn = null;
    view.setProps({});
    if (!next) return;
    // Follow the words only while the caret is still where they go.
    const words = draw(view.state.doc, next);
    const { from, to } = view.state.selection;
    if (from >= words.from && to <= words.to) revealPreview(view);
  };
  update();
  const unsubscribe = source.subscribe(update);
  return () => {
    unsubscribe();
    shown = null;
    if (!view.isDestroyed) view.setProps({ decorations: () => null });
  };
}
