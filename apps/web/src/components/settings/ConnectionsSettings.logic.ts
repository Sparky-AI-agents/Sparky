import type { DesktopBridge, DesktopWslState } from "@sparky/contracts";

/** Whether the WSL backend row shows: once WSL state loads, when it is usable, on, or WSL-only. */
export function isWslSettingsRowVisible(input: {
  readonly state: DesktopWslState | null;
  readonly error: string | null;
}): boolean {
  const { state, error } = input;
  return state ? state.available || state.enabled || state.wslOnly : error !== null;
}

type WslEnableBridge = Pick<DesktopBridge, "setWslOnly" | "setWslDistro" | "setWslBackendEnabled">;

/** Stages the WSL preferences before enabling; only the last call relaunches WSL with the full selection. */
export async function applyWslEnableSelection(input: {
  readonly bridge: WslEnableBridge;
  readonly mode: "both" | "wsl-only";
  readonly nextDistro: string | null;
  readonly persistedDistro: string | null;
}): Promise<DesktopWslState> {
  const { bridge, mode, nextDistro, persistedDistro } = input;
  await bridge.setWslOnly(mode === "wsl-only");
  if (persistedDistro !== nextDistro) {
    await bridge.setWslDistro(nextDistro);
  }
  return await bridge.setWslBackendEnabled(true);
}
