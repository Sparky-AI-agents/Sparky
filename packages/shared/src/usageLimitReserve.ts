import type { ServerProviderUsageLimits } from "@sparky/contracts";
import type { ReserveUsageLimitPercent } from "@sparky/contracts/settings";

/** A reading older than this cannot pause anything. */
export const RESERVE_USAGE_MAX_AGE_MS = 10 * 60_000;

/** Shown as the stop reason on a turn that the reserve paused. */
export const RESERVE_STOP_REASON = "Paused to keep part of your usage limit for you.";

/**
 * When an account reaching the kept share should be held: the epoch ms at which every window
 * past the line has reset, or null to hold nothing. An unknown reset, an unread or stale reading,
 * and an account that reports no limits all hold nothing.
 */
export function reserveUsageLimitResetAt(
  usageLimits: ServerProviderUsageLimits | undefined,
  keepPercent: ReserveUsageLimitPercent,
  nowMs: number,
): number | null {
  if (keepPercent === 0 || !usageLimits || usageLimits.unavailable) return null;
  if (usageLimits.windows.length === 0) return null;
  const checkedAt = Date.parse(usageLimits.checkedAt);
  if (!Number.isFinite(checkedAt) || nowMs - checkedAt > RESERVE_USAGE_MAX_AGE_MS) return null;
  const line = 100 - keepPercent;
  let latest: number | null = null;
  for (const window of usageLimits.windows) {
    if (window.usedPercent < line) continue;
    const resetMs = Date.parse(window.resetsAt ?? "");
    if (!Number.isFinite(resetMs)) return null;
    if (resetMs <= nowMs) continue;
    latest = latest === null ? resetMs : Math.max(latest, resetMs);
  }
  return latest;
}
