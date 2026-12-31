import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { closeBar, openBar, useSkyDoveState } from "../../skyDove/skyDoveSession";
import { SkyDoveCube } from "../SkyDoveCube";
import { SidebarMenuItem } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/** Whether the sidebar footer has the SkyDove entry. Only the desktop app on Windows can. */
export function useHasSkyDoveEntry(): boolean {
  const [hidden] = useHiddenNavigationEntries();
  return window.desktopBridge?.skyDove !== undefined && !hidden.includes("skyDove");
}

/** The SkyDove entry in the sidebar footer. */
export function SkyDoveSidebarButton() {
  const gt = useGT();
  const navigate = useNavigate();
  const settings = usePrimarySettings();
  const { open } = useSkyDoveState();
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
          <SkyDoveCube className="size-4" />
        </TooltipTrigger>
        <TooltipPopup align="center" side="top">
          {label}
        </TooltipPopup>
      </Tooltip>
    </SidebarMenuItem>
  );
}
