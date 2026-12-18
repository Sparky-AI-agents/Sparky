import { describe, expect, it } from "vite-plus/test";

import { resolveComposerControlsOwnership } from "./composerControlsOwnership";

describe("resolveComposerControlsOwnership", () => {
  it("shows a labelled chip while it fits and moves Permissions to the overflow when it does not", () => {
    expect(
      resolveComposerControlsOwnership({ collapsed: false, measuredHiddenBlockCount: 0 }),
    ).toMatchObject({ accessDisplay: "label", overflowShowsPermissions: false });
    expect(
      resolveComposerControlsOwnership({ collapsed: true, measuredHiddenBlockCount: 1 }),
    ).toMatchObject({ accessDisplay: "icon", overflowShowsPermissions: true });
  });
});
