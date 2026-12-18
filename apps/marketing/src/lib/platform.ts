export type Platform = { os: "mac" | "win" | "linux"; arch?: "arm64" };

export function detectPlatform(userAgent: string, maxTouchPoints: number): Platform | null {
  // Mobile user agents are not desktop downloads.
  if (/Android|iPhone|iPad|iPod/i.test(userAgent)) return null;
  if (/Win/i.test(userAgent)) return { os: "win" };
  // iPadOS Safari sends a Mac user agent by default; only the touch screen
  // tells it apart from a Mac.
  if (/Mac/i.test(userAgent)) return maxTouchPoints > 1 ? null : { os: "mac" };
  if (/Linux/i.test(userAgent)) {
    return /aarch64|arm64/i.test(userAgent) ? { os: "linux", arch: "arm64" } : { os: "linux" };
  }
  return null;
}
