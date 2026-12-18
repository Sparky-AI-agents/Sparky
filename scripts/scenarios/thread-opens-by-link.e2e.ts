import { expect } from "e2e";

import { test, WEB } from "./sparky.ts";

test(
  "A seeded thread opens by its link and shows its history",
  WEB,
  async ({ sparky, app, screen }) => {
    const project = await sparky.project("demo");
    const thread = await sparky.thread({
      project,
      title: "Earlier work",
      messages: ["first", "second"],
    });
    await sparky.open(thread);

    await expect(screen.getByText("second fixture turn complete", { exact: false })).toBeVisible();
    await app.screenshot("thread");
  },
);
