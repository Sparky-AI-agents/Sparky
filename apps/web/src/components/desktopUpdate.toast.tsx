import type { DesktopBridge, DesktopUpdateState } from "@sparky/contracts";
import { AsyncResult } from "effect/reactivity";
import { type M, getMessages, mSource, msg, T } from "gt-react";
import { ArrowRightIcon } from "lucide-react";

import { APP_VERSION } from "../branding";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { desktopUpdateStateAtom } from "../state/desktopUpdate";
import {
  getDesktopUpdateDownloadedVersion,
  getDesktopUpdateReleaseUrl,
} from "./desktopUpdate.logic";
import { stackedThreadToast, toastManager } from "./ui/toast";

type DesktopUpdateShell = Pick<DesktopBridge, "openExternal">;

export async function openDesktopUpdateReleaseNotes(
  shell: DesktopUpdateShell | undefined,
  releaseUrl: string,
): Promise<void> {
  try {
    if (shell && (await shell.openExternal(releaseUrl))) return;
  } catch {}
  toastManager.add({
    type: "error",
    title: (await getMessages())(msg("Unable to open release notes")),
  });
}

function ReleaseNotesLink({
  shell,
  releaseUrl,
}: {
  shell: DesktopUpdateShell;
  releaseUrl: string;
}) {
  return (
    <button
      className="ml-2 inline cursor-pointer text-muted-foreground underline decoration-dotted underline-offset-4 transition-colors hover:text-foreground"
      onClick={() => {
        void openDesktopUpdateReleaseNotes(shell, releaseUrl);
      }}
      type="button"
    >
      <T>Read more</T>
      <ArrowRightIcon
        aria-hidden
        className="ml-1 inline size-3 -rotate-45 align-[-0.125em]"
        strokeWidth={2.25}
      />
    </button>
  );
}

export function showDesktopUpdateDownloadedToast(
  shell: DesktopUpdateShell,
  state: DesktopUpdateState,
  m: M,
): void {
  const releaseUrl = getDesktopUpdateReleaseUrl(getDesktopUpdateDownloadedVersion(state));
  toastManager.add({
    type: "success",
    title: m(msg("Update downloaded")),
    description: (
      <>
        <T>Restart the app from the update button to install it.</T>
        {releaseUrl ? <ReleaseNotesLink releaseUrl={releaseUrl} shell={shell} /> : null}
      </>
    ),
  });
}

/** Tells the user when the last install did not apply, once per version. */
export function startDesktopUpdateLaunchNotice(m: M = mSource): () => void {
  let notifiedNotAppliedVersion: string | null = null;
  return appAtomRegistry.subscribe(
    desktopUpdateStateAtom,
    (result) => {
      const notAppliedVersion =
        AsyncResult.getOrElse(result, () => null)?.notAppliedVersion ?? null;
      if (notAppliedVersion === null || notifiedNotAppliedVersion === notAppliedVersion) return;
      notifiedNotAppliedVersion = notAppliedVersion;
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Update did not apply")),
          description: m(
            msg`Sparky is still on ${{ current: APP_VERSION }}. Install ${{ version: notAppliedVersion }} again from the update button.`,
          ),
        }),
      );
    },
    { immediate: true },
  );
}
