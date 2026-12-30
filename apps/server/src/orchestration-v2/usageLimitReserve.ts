import type { IsoDateTime, ServerProvider } from "@sparky/contracts";
import type { ReserveUsageLimitPercent } from "@sparky/contracts/settings";
import { exhaustedUsageWindow } from "@sparky/shared/usageLimits";

/** The stop reason of a paused turn, which also tells its interrupt apart from a user's Stop. */
export const RESERVE_STOP_REASON = "Paused to keep part of your usage limit for you.";

/**
 * The window past the kept share that holds `model`, the last to reset when several do. An old
 * reading still counts, as usage only rises until the reset. An unknown reset holds nothing.
 */
export function reserveWindow(
  account: ServerProvider,
  keepPercent: ReserveUsageLimitPercent,
  model: string,
  nowMs: number,
) {
  const limits = account.usageLimits;
  if (keepPercent === 0 || !limits || limits.unavailable) return undefined;
  const windows = limits.windows
    .filter((window) => Date.parse(window.resetsAt ?? "") > nowMs)
    .map((window) =>
      window.usedPercent >= 100 - keepPercent ? { ...window, usedPercent: 100 } : window,
    )
    .toSorted((a, b) => Date.parse(b.resetsAt ?? "") - Date.parse(a.resetsAt ?? ""));
  return exhaustedUsageWindow({ ...account, usageLimits: { ...limits, windows } }, nowMs, model);
}

/**
 * The reset that work the user did not send waits for on this account, or null to start it.
 * `storedUntil` covers the time after a restart before the account's first reading.
 */
export function reserveHeldUntil(
  account: ServerProvider | undefined,
  keepPercent: ReserveUsageLimitPercent,
  model: string,
  nowMs: number,
  storedUntil?: IsoDateTime,
): IsoDateTime | null {
  if (keepPercent === 0 || !account) return null;
  if (!account.usageLimits?.windows.length) {
    return storedUntil !== undefined && Date.parse(storedUntil) > nowMs ? storedUntil : null;
  }
  return reserveWindow(account, keepPercent, model, nowMs)?.resetsAt ?? null;
}
