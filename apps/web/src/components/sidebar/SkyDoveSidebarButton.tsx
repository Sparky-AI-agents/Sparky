import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { closeBar, openBar, useSkyDoveState } from "../../skyDove/skyDoveSession";
import { SparkyLogo } from "../SparkyLogo";
import { SidebarMenuItem } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/** The SkyDove entry in the sidebar footer. Only the desktop app on Windows has it. */
export function SkyDoveSidebarButton() {
  return window.desktopBridge?.skyDove ? <SkyDoveEntry /> : null;
}

function SkyDoveEntry() {
  const gt = useGT();
  const navigate = useNavigate();
  const [hidden] = useHiddenNavigationEntries();
  const settings = usePrimarySettings();
  const { open } = useSkyDoveState();
  if (hidden.includes("skyDove")) return null;
  const onClick = () => {
    if (open) return void closeBar();
    // Nothing runs until the user has read and agreed on its settings page.
    if (!settings.skyDove.accepted) return void navigate({ to: "/settings/skydove" });
    openBar();
  };
  const label = open ? gt`Close SkyDove` : gt`SkyDove`;
  return (
    <SidebarMenuItem data-sidebar-update="" className="ms-auto shrink-0">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={label}
              aria-pressed={open}
              onClick={onClick}
              className="inline-flex size-8 items-center justify-center rounded-full text-info outline-hidden ring-ring transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset"
            />
          }
        >
          <SparkyLogo className="size-4" />
        </TooltipTrigger>
        <TooltipPopup align="center" side="top">
          {label}
        </TooltipPopup>
      </Tooltip>
    </SidebarMenuItem>
  );
}
