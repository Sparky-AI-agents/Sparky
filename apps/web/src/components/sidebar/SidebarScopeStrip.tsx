import type { EnvironmentId } from "@sparky/contracts";
import { useGT } from "gt-react";
import { AlarmClockIcon, LayersIcon, UserRoundIcon, UsersIcon } from "lucide-react";
import { memo, type ReactNode } from "react";

import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton } from "../ui/sidebar";
import type { SidebarScope, SidebarScopeKey } from "./sidebarScopes";

export interface SidebarScopeStripProps {
  readonly scopes: readonly SidebarScope[];
  readonly allCount: number;
  readonly selected: SidebarScopeKey | null;
  readonly snoozedCount: number;
  readonly snoozedExpanded: boolean;
  readonly onSelectScope: (environmentId: EnvironmentId) => void;
  readonly onSelectAll: () => void;
  readonly onToggleSnoozed: () => void;
}

/**
 * Floating scope buttons at the bottom of the sidebar. Choosing a scope sets the project scope the
 * list already filters by, so the list and the thread counts follow it. Choosing the selected
 * scope, or All projects, returns to the full list.
 */
export const SidebarScopeStrip = memo(function SidebarScopeStrip({
  scopes,
  allCount,
  selected,
  snoozedCount,
  snoozedExpanded,
  onSelectScope,
  onSelectAll,
  onToggleSnoozed,
}: SidebarScopeStripProps) {
  const gt = useGT();
  return (
    <div
      role="group"
      aria-label={gt`Scopes`}
      className="absolute bottom-2 left-2 z-10 flex w-44 max-w-[calc(100%-1rem)] flex-col gap-0.5 rounded-xl border border-sidebar-border bg-sidebar/95 p-1 shadow-sm backdrop-blur group-data-[collapsible=icon]:hidden"
    >
      {scopes.map((scope) => (
        <ScopeButton
          key={scope.environmentId}
          label={scope.label}
          count={scope.count}
          icon={scope.personal ? <UserRoundIcon /> : <UsersIcon />}
          pressed={selected === scope.environmentId}
          onClick={() => onSelectScope(scope.environmentId)}
        />
      ))}
      <ScopeButton
        label={gt`All projects`}
        count={allCount}
        icon={<LayersIcon />}
        pressed={selected === "all"}
        onClick={onSelectAll}
      />
      <div aria-hidden className="mx-2 my-0.5 h-px bg-sidebar-border" />
      <ScopeButton
        label={gt({ context: "sidebar section" })`Snoozed`}
        count={snoozedCount}
        icon={<AlarmClockIcon />}
        pressed={snoozedExpanded}
        onClick={onToggleSnoozed}
      />
    </div>
  );
});

function ScopeButton({
  label,
  count,
  icon,
  pressed,
  onClick,
}: {
  readonly label: string;
  readonly count: number;
  readonly icon: ReactNode;
  readonly pressed: boolean;
  readonly onClick: () => void;
}) {
  return (
    <SharedTooltipTrigger
      side="right"
      label={label}
      render={
        <SidebarMenuButton
          size="sm"
          type="button"
          aria-label={label}
          aria-pressed={pressed}
          isActive={pressed}
          onClick={onClick}
        />
      }
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="text-2xs tabular-nums text-sidebar-muted-foreground">{count}</span>
    </SharedTooltipTrigger>
  );
}
