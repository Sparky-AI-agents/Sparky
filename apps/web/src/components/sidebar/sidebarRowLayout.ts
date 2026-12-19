import type { SidebarRowLayout, SidebarRowToken } from "@sparky/client-runtime/thread-row-layout";

export * from "@sparky/client-runtime/thread-row-layout";

const COMMANDER_INLINE_ITEMS = new Set(["pullRequest", "issues", "terminals", "subagents"]);

/**
 * A Commander row's picture spans the top two lines, so its small badges ride at the end of the
 * title line instead of taking a third line under the picture.
 */
export function commanderRowLayout(layout: SidebarRowLayout): SidebarRowLayout {
  if (!layout.middle.some((token) => token.id === "title")) return layout;
  const moved = layout.bottom.filter((token) => COMMANDER_INLINE_ITEMS.has(token.id));
  if (moved.length === 0) return layout;
  return {
    ...layout,
    middle: [...layout.middle, ...moved],
    bottom: layout.bottom.filter((token) => !COMMANDER_INLINE_ITEMS.has(token.id)),
    keepLines: layout.keepLines.filter((line) => line !== "bottom"),
  };
}

const SHARED_TEXT_CLASS_NAME = "min-w-0 max-w-max basis-0 grow-[100]";

/**
 * Text items split a crowded line evenly and give back what they don't need, so a short branch
 * keeps its full width beside a long project name. Spacers get only what the text leaves over.
 */
export function sidebarRowItemFlexClassName(token: SidebarRowToken, titleStretches: boolean) {
  switch (token.id) {
    case "spacer":
      return "min-w-0 flex-1";
    case "title":
      // A crowded line still leaves the title a few characters.
      return titleStretches
        ? "min-w-12 basis-0 grow-[100]"
        : "min-w-12 max-w-max basis-0 grow-[100]";
    case "projectName":
      return SHARED_TEXT_CLASS_NAME;
    case "branch":
    case "environment":
      return token.form === "compact" ? "shrink-0" : SHARED_TEXT_CLASS_NAME;
    default:
      return "shrink-0";
  }
}
