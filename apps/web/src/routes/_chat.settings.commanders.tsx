import { createFileRoute } from "@tanstack/react-router";
import { CommandersSettingsPanel } from "../components/settings/CommandersSettingsPanel";

export const Route = createFileRoute("/_chat/settings/commanders")({
  component: CommandersSettingsPanel,
});
