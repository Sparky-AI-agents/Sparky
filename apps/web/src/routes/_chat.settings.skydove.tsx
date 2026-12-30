import { createFileRoute } from "@tanstack/react-router";

import { SkyDoveSettingsPage } from "../components/settings/SkyDoveSettingsPage";

export const Route = createFileRoute("/_chat/settings/skydove")({
  component: SkyDoveSettingsPage,
});
