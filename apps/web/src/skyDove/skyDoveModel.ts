import type { ModelSelection, ServerProvider } from "@sparky/contracts";
import type { UnifiedSettings } from "@sparky/contracts/settings";

import { resolveDefaultModelSettingsPresentation } from "../components/settings/ProjectDefaultsSettings.logic";
import { providerInstanceEntriesFor } from "../providerInstances";

/** SkyDove's own model, or the one new threads use, which may be picked automatically. */
export function resolveSkyDoveModel(
  settings: UnifiedSettings,
  providers: ReadonlyArray<ServerProvider>,
): ModelSelection | null {
  return (
    settings.skyDove.modelSelection ??
    resolveDefaultModelSettingsPresentation({
      entries: providerInstanceEntriesFor(providers, settings, null),
      providers,
      settings,
      projectId: null,
    }).selection
  );
}
