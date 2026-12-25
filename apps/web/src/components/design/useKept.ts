import { useState } from "react";

/** Keeps the last value while the next revision loads, so the canvas does not flash. */
export function useKept<T>(value: T | null, identity: string): T | null {
  const [kept, setKept] = useState({ identity, value });
  if (kept.identity !== identity || (value !== null && kept.value !== value)) {
    setKept({ identity, value });
  }
  return value ?? (kept.identity === identity ? kept.value : null);
}
