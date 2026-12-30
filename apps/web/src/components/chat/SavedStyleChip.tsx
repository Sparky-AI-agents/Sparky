import { PaletteIcon } from "lucide-react";
import { ContextChip, ContextChipLabel } from "../ContextChip";

/** Draws from the reference alone, so it outlives the style being deleted. */
export function SavedStyleChip(props: { label: string; copyMarkdown?: string | undefined }) {
  return (
    <ContextChip
      kind="skill"
      data-markdown-copy={props.copyMarkdown}
      className={props.copyMarkdown ? "select-all" : undefined}
    >
      <PaletteIcon aria-hidden />
      <ContextChipLabel>{props.label}</ContextChipLabel>
    </ContextChip>
  );
}
