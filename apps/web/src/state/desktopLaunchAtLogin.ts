import type { DesktopBridge, DesktopLaunchAtLoginState } from "@sparky/contracts";
import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "~/rpc/atomRegistry";

type DesktopLaunchAtLoginBridge = DesktopBridge["launchAtLogin"];

export function getDesktopLaunchAtLoginBridge(): DesktopLaunchAtLoginBridge | undefined {
  return typeof window === "undefined" ? undefined : window.desktopBridge?.launchAtLogin;
}

/** The OS login item, read live so a change made in the OS settings shows here. */
export const desktopLaunchAtLoginStateAtom = Atom.make(
  Effect.gen(function* () {
    const bridge = getDesktopLaunchAtLoginBridge();
    if (!bridge) return null;
    return yield* Effect.promise((): Promise<DesktopLaunchAtLoginState> => bridge.getState());
  }).pipe(Effect.withSpan("loadDesktopLaunchAtLoginState")),
).pipe(
  Atom.keepAlive,
  Atom.swr({ staleTime: 30_000, revalidateOnMount: true }),
  Atom.withLabel("desktop:launch-at-login:load"),
);

export function refreshDesktopLaunchAtLoginState(): void {
  appAtomRegistry.refresh(desktopLaunchAtLoginStateAtom);
}
