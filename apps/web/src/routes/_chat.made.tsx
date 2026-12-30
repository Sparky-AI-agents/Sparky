import { createFileRoute } from "@tanstack/react-router";

import { MadePage } from "../components/made/MadePage";

export const Route = createFileRoute("/_chat/made")({
  component: MadePage,
});
