import { createFileRoute } from "@tanstack/react-router";

import { ThreadComparePage } from "../components/compare/ThreadComparePage";
import { compareSearchFromUrl } from "../components/compare/threadCompare.logic";

export const Route = createFileRoute("/_chat/compare")({
  validateSearch: compareSearchFromUrl,
  component: ThreadComparePage,
});
