import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { SPARKY_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./sparky.ts";

test(
  "Going back from an unsent draft reveals the reopened thread in the sidebar",
  WEB,
  async ({ sparky, app, browser, screen }) => {
    const project = await sparky.project("first-project");
    await sparky.project("other-project");
    await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(SPARKY_HOME, app.baseUrl);
        yield* client.subscribeServerConfig({}).pipe(
          Stream.filter((event) => {
            const providers =
              event.type === "snapshot"
                ? event.config.providers
                : event.type === "providerStatuses"
                  ? event.payload.providers
                  : [];
            return providers.some(
              (provider) =>
                provider.instanceId === "devReplay" &&
                provider.models.some((model) => model.slug === "multi-turn"),
            );
          }),
          Stream.runHead,
        );
      }).pipe(Effect.scoped, Effect.timeout("30 seconds")),
    );
    const thread = await sparky.thread({
      project,
      title: "First project conversation",
      messages: ["Resume earlier work"],
    });
    await sparky.open(thread);

    const threadRow = browser.locator(`[data-sidebar-row$=":${thread.threadId}"]`);
    await threadRow.waitFor({ timeout: 120_000 });
    await screen.getByRole("link", "Sparky home").click();
    await browser.locator("[data-draft-project-trigger]").waitFor();

    await screen.getByRole("combobox", "Projects", { exact: true }).click();
    await screen.getByRole("option", "other-project", { exact: true }).click();
    await screen.getByRole("combobox", "Projects: other-project").waitFor();
    await threadRow.waitFor({ state: "hidden" });

    await browser.back();
    await screen.getByText("Resume earlier work", { exact: true }).waitFor();
    await app.screenshot("thread-reopened-from-history");
    await expect(threadRow).toBeVisible();
  },
);
