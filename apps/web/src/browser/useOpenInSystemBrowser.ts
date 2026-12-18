import type { EnvironmentId } from "@sparky/contracts";
import { isWildcardHost } from "@sparky/shared/hostClassification";
import { isLoopbackHost } from "@sparky/shared/preview";
import { msg, useMessages } from "gt-react";

import { readLocalApi } from "~/localApi";

/** The port of an http(s) URL on a loopback or wildcard host; null for any other URL. */
export function loopbackWebPort(url: string): number | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!isLoopbackHost(parsed.hostname) && !isWildcardHost(parsed.hostname)) return null;
    return Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
  } catch {
    return null;
  }
}

/** Opens a link in the system browser. Every environment is this machine, so the URL opens as given. */
export function useOpenInSystemBrowser(
  _environmentId: EnvironmentId | null,
): (url: string) => Promise<void> {
  const m = useMessages();
  return async (url) => {
    const api = readLocalApi();
    if (!api) throw new Error(m(msg("Link opening is unavailable.")));
    await api.shell.openExternal(url);
  };
}
