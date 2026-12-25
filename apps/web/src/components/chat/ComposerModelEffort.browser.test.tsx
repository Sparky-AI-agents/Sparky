import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@sparky/contracts";
import { createModelCapabilities } from "@sparky/shared/model";
import { expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { ComposerPickerFooter, describeComposerEffort } from "./ComposerModelEffort";
import type { TraitsSelectionInput } from "./TraitsPicker";

// Shaped like Devin over ACP: its session mode comes first, and its reasoning id is its own.
const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "fusion",
    name: "Fusion (Claude Opus 5.5 Medium + SWE-2 High)",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "mode",
          label: "Session Mode",
          type: "select",
          currentValue: "bypass",
          options: [
            { id: "code", label: "Code" },
            { id: "plan", label: "Plan" },
            { id: "bypass", label: "Bypass Permissions" },
          ],
        },
        {
          id: "thought_level",
          label: "Thinking",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "speed",
          label: "Speed",
          type: "select",
          currentValue: "standard",
          options: [
            { id: "standard", label: "Standard" },
            { id: "fast", label: "Fast" },
          ],
        },
        { id: "auto_approve", label: "Auto-approve tools", type: "boolean", currentValue: false },
      ],
    }),
  },
];

function traitsInput(
  modelOptions: ReadonlyArray<ProviderOptionSelection>,
  onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) => void,
): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make("acpRegistry"),
    instanceId: ProviderInstanceId.make("devin"),
    models,
    model: "fusion",
    modelOptions,
    onModelOptionsChange,
  };
}

it("draws an agent's reasoning as bars on the composer trigger", async () => {
  const traits = traitsInput([], () => {});
  await using screen = await render(
    <p role="status">{describeComposerEffort(traits, "bars", "sm").suffix}</p>,
    { router: false },
  );
  const status = screen.getByRole("status");
  expect(status.element().querySelector("[data-composer-effort-glyph]")).not.toBeNull();
});

it("offers multi-model as a footer toggle that starts off", async () => {
  const toggles: boolean[] = [];
  await using screen = await render(
    <ComposerPickerFooter
      traits={null}
      runtimeMode="full-access"
      runtimeModeOptions={[]}
      onRuntimeModeChange={() => {}}
      multipleModel={{ enabled: false, onChange: (enabled) => toggles.push(enabled) }}
    />,
    { router: false },
  );
  const toggle = screen.getByRole("button", { name: "Multi-model", exact: true });
  expect(toggle.element().getAttribute("aria-pressed")).toBe("false");
  await toggle.click();
  expect(toggles).toEqual([true]);
});
