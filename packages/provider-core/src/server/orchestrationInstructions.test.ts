import { assert, describe, it } from "@effect/vitest";

import {
  SPARKY_CODE_BROWSER_TOOL_INSTRUCTIONS,
  SPARKY_CODE_DEVICE_TOOL_INSTRUCTIONS,
  SPARKY_CODE_ORCHESTRATION_INSTRUCTIONS,
  sparkyAcpPromptWithInstructions,
  sparkyOrchestrationPrompt,
  sparkyOrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

describe("Sparky device instructions", () => {
  it.each([
    ["device", "## Sparky devices"],
    ["browser", "## Sparky browser"],
  ] as const)(
    "reach OpenCode and Cursor only when the session holds %s access",
    (tool, heading) => {
      const prompt = (input: {
        readonly granted: boolean;
        readonly orchestrationDelivered: boolean;
        readonly delivered: boolean;
      }) =>
        sparkyOrchestrationPrompt({
          prompt: "Check the login screen.",
          hasSparkyMcp: true,
          hasDeviceTools: tool === "device" && input.granted,
          hasBrowserTools: tool === "browser" && input.granted,
          orchestrationDelivered: input.orchestrationDelivered,
          deviceInstructionsDelivered: tool === "device" && input.delivered,
          browserInstructionsDelivered: tool === "browser" && input.delivered,
        });
      const block =
        tool === "device"
          ? SPARKY_CODE_DEVICE_TOOL_INSTRUCTIONS
          : SPARKY_CODE_BROWSER_TOOL_INSTRUCTIONS.trim();
      assert.include(
        sparkyOrchestrationSystemPrompt(true, tool === "device", tool === "browser"),
        block,
      );
      assert.notInclude(sparkyOrchestrationSystemPrompt(true, false, false), heading);
      assert.isUndefined(sparkyOrchestrationSystemPrompt(false, true, true));

      assert.include(
        prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
        block,
      );
      assert.notInclude(
        prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
        heading,
      );

      const late = prompt({ granted: true, orchestrationDelivered: true, delivered: false });
      assert.include(late, block);
      assert.notInclude(late, SPARKY_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
      assert.equal(
        prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
        "Check the login screen.",
      );
    },
  );

  it("send a provider's own guidance to a conversation that already had the rest", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      sparkyOrchestrationPrompt({
        prompt: "Check the login screen.",
        hasSparkyMcp: true,
        hasDeviceTools: false,
        hasBrowserTools: false,
        orchestrationDelivered: true,
        deviceInstructionsDelivered: false,
        browserInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    assert.notInclude(providerRun(false), SPARKY_CODE_ORCHESTRATION_INSTRUCTIONS.trim());
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasSparkyMcp: true,
      hasDeviceTools: false,
      hasBrowserTools: false,
    } as const;
    const withDevices = sparkyAcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    for (const hasBrowserTools of [false, true]) {
      const next = { ...state, hasBrowserTools };
      const text = sparkyAcpPromptWithInstructions({
        prompt: "Hi.",
        state: next,
        previousState: state,
      });
      assert.equal(text.includes("## Sparky browser"), hasBrowserTools);
      assert.equal(
        sparkyAcpPromptWithInstructions({ prompt: "Again.", state: next, previousState: next }),
        "Again.",
      );
      assert.notInclude(
        sparkyAcpPromptWithInstructions({
          prompt: "No browser.",
          state,
          previousState: { ...state, hasBrowserTools: true },
        }),
        "## Sparky browser",
      );
    }
    assert.include(withDevices, SPARKY_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.equal(
      sparkyAcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(sparkyAcpPromptWithInstructions({ prompt: "Hi.", state }), "## Sparky devices");
    const withProxy = sparkyAcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(sparkyAcpPromptWithInstructions({ prompt: "Hi.", state }), "tool_call(");
  });
});
