import { expect } from "e2e";

import { test, WEB } from "./sparky.ts";

test("An invalid host filter keeps the Issues page open", WEB, async ({ sparky, app, browser }) => {
  await sparky.project("demo");
  await sparky.open("/issues?host=true");

  await app.screenshot("issues-invalid-host");
  await expect(browser.locator("h1")).toHaveText("Issues");
});
