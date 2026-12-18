/**
 * How the permissions chip shows and whether it moved into the overflow menu. The chip always
 * shows, so it owns the composer.mode shortcut; when the width measurement moves it into the
 * overflow menu, Permissions show there instead.
 */
export function resolveComposerControlsOwnership(input: {
  readonly collapsed: boolean;
  /** How many trailing blocks the width measurement moved into the overflow menu. */
  readonly measuredHiddenBlockCount: number;
}) {
  const accessDisplay = input.collapsed ? ("icon" as const) : ("label" as const);
  const modeHidden = input.measuredHiddenBlockCount > 0;
  const hiddenBlockIds = modeHidden ? (["mode"] as const) : ([] as const);
  return {
    accessDisplay,
    hiddenBlockCount: hiddenBlockIds.length,
    hiddenBlockIds,
    overflowShowsPermissions: modeHidden,
  };
}
