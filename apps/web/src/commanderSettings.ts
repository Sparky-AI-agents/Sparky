import type { Commander, ProjectId, ServerSettings } from "@sparky/contracts";
import { BUILTIN_COMMANDERS, resolveCommanders } from "@sparky/shared/commanders";
import { resolveProjectSettings } from "@sparky/shared/projectSettings";

/** Every Commander a project offers: the built-ins, then the environment's list, then the project's. */
export function commandersForProject(
  settings: ServerSettings | null,
  projectId: ProjectId | null,
): ReadonlyArray<Commander> {
  if (settings === null) return BUILTIN_COMMANDERS;
  return resolveCommanders({
    global: resolveProjectSettings(settings, projectId).settings.commanders,
  });
}
