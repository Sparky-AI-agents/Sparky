import * as Schema from "effect/Schema";
import { ExternalLinkIcon, SparklesIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useEffect, useId, useState } from "react";
import { flushSync } from "react-dom";
import { isElectron } from "../../env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { ensureLocalApi } from "../../localApi";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { Button } from "../ui/button";
import { Popover, PopoverCreateHandle, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SidebarMenuItem } from "../ui/sidebar";

export const SIDEBAR_WHATS_NEW_URL = "https://sparky.llc/changelog";

const SEEN_VERSION_KEY = "sparky:whats-new-seen-version";

/** An empty seen version means this device has no baseline yet, so the first run never shows the sign. */
export function getWhatsNewVersion(seenVersion: string, currentVersion: string): string | null {
  return seenVersion !== "" && seenVersion !== currentVersion ? currentVersion : null;
}

function openChangelog() {
  void ensureLocalApi().shell.openExternal(SIDEBAR_WHATS_NEW_URL);
}

function SidebarWhatsNewFrame() {
  const gt = useGT();
  const [loaded, setLoaded] = useState(false);
  return (
    <div className="relative h-[min(30rem,calc(100vh-7rem))] w-full overflow-hidden rounded-md">
      {loaded ? null : (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">
          <T>Loading changelog…</T>
        </div>
      )}
      <iframe
        className="absolute inset-0 size-full border-0"
        onLoad={() => setLoaded(true)}
        referrerPolicy="no-referrer"
        sandbox="allow-scripts allow-popups"
        src={SIDEBAR_WHATS_NEW_URL}
        title={gt`Sparky changelog`}
      />
    </div>
  );
}

/** Shows after the desktop app moves to a new version, in the update sign's slot. */
export function SidebarWhatsNewPill({ updateSignShown }: { readonly updateSignShown: boolean }) {
  const state = useDesktopUpdateState();
  const gt = useGT();
  const currentVersion = isElectron ? state?.currentVersion : undefined;
  const [seenVersion, setSeenVersion] = useLocalStorage(SEEN_VERSION_KEY, "", Schema.String);
  // Baseline the first run so the next update, not the install itself, triggers the sign.
  useEffect(() => {
    if (!currentVersion || seenVersion !== "") return;
    // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- writes this device's localStorage baseline once
    setSeenVersion(currentVersion);
  }, [currentVersion, seenVersion, setSeenVersion]);

  const [popoverHandle] = useState(() => PopoverCreateHandle());
  const triggerId = useId();
  const [open, setOpen] = useState(false);

  const visible =
    currentVersion !== undefined &&
    !updateSignShown &&
    getWhatsNewVersion(seenVersion, currentVersion) !== null;
  if (!visible || currentVersion === undefined) return null;

  const markSeen = () => setSeenVersion(currentVersion);
  const openAndMarkSeen = () => {
    openChangelog();
    markSeen();
  };

  return (
    <SidebarMenuItem
      data-sidebar-update=""
      className="ms-auto shrink-0 [[data-sidebar-update]+&]:ms-0"
    >
      <Popover
        handle={popoverHandle}
        onOpenChange={(nextOpen, details) => {
          // A click opens the changelog in the browser, so it must not also toggle the card.
          if (details.reason === "trigger-press") {
            details.cancel();
            return;
          }
          setOpen(nextOpen);
        }}
        open={open}
        triggerId={triggerId}
      >
        <PopoverTrigger
          closeDelay={150}
          handle={popoverHandle}
          id={triggerId}
          openOnHover
          render={
            <button
              aria-label={gt`What's new`}
              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-sidebar-control-surface text-sidebar-foreground outline-hidden ring-ring transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset"
              onClick={openAndMarkSeen}
              onFocus={(event) => {
                if (!event.currentTarget.matches(":focus-visible")) return;
                flushSync(() => popoverHandle.open(triggerId));
              }}
              type="button"
            />
          }
        >
          <SparklesIcon aria-hidden className="size-4" />
        </PopoverTrigger>
        <PopoverPopup align="end" initialFocus={false} side="top" width="lg">
          <div className="flex w-full flex-col gap-2 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm leading-5 font-medium">
                <T>What's new</T>
              </div>
              <Button onClick={markSeen} size="sm" variant="ghost">
                <T>Dismiss</T>
              </Button>
            </div>
            <SidebarWhatsNewFrame />
            <div className="flex justify-end">
              <Button onClick={openAndMarkSeen} size="sm">
                <T>Open in browser</T>
                <ExternalLinkIcon aria-hidden className="size-3" />
              </Button>
            </div>
          </div>
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
}
