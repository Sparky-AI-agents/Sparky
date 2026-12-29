import { Fragment, type ReactNode } from "react";

import { useClientSettings, useClientSettingsHydrated } from "../hooks/useSettings";
import { findPrivateInfoRanges, splitPrivateInfo } from "../lib/privateInfo";
import { cn } from "../lib/utils";

/** Covers private details while the setting is on, and until it is known to be off. */
export function usePrivateInfoCovered(): boolean {
  const hydrated = useClientSettingsHydrated();
  const enabled = useClientSettings((settings) => settings.hidePrivateInfo);
  return !hydrated || enabled;
}

/** A solid block the width of its content. Styles live in index.css. */
export function PrivateCover({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return <span className={cn("private-cover", className)}>{children}</span>;
}

/** Plain text with its private details covered, while they are covered. */
export function PrivateText({ children }: { readonly children: string }) {
  const covered = usePrivateInfoCovered();
  if (!covered) return children;
  const ranges = findPrivateInfoRanges(children);
  if (ranges.length === 0) return children;
  return splitPrivateInfo(children, ranges).map((piece, index) =>
    piece.covered ? (
      <PrivateCover key={index}>{piece.value}</PrivateCover>
    ) : (
      <Fragment key={index}>{piece.value}</Fragment>
    ),
  );
}
