import type { DesignId, ScopedThreadRef } from "@sparky/contracts";
import { hostedDesignLink } from "@sparky/shared/threadLinks";
import { msg } from "gt-react";

import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { configuredHostedAppUrl } from "~/hostedPairing";

export const copyDesignLink = (threadRef: ScopedThreadRef, designId: DesignId) =>
  writeTextToClipboard(hostedDesignLink(threadRef, designId, configuredHostedAppUrl()), {
    target: "link",
    unavailableMessage: msg("Clipboard API is unavailable while copying link."),
    failureMessage: msg("Failed to copy link to the clipboard."),
  });
