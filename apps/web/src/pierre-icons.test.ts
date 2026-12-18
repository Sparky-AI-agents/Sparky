import { assert, describe, it } from "vite-plus/test";

import { SPARKY_PIERRE_ICONS } from "./pierre-icons";

describe("Pierre file icons", () => {
  it("ships every custom icon referenced by the extended resolver", () => {
    const customIconNames = new Set(
      [
        ...Object.values(SPARKY_PIERRE_ICONS.byFileName),
        ...Object.values(SPARKY_PIERRE_ICONS.byFileExtension),
      ].filter((name) => name.startsWith("sparky-")),
    );
    for (const iconName of customIconNames) {
      assert.include(SPARKY_PIERRE_ICONS.spriteSheet, `id="${iconName}"`);
    }
  });
});
