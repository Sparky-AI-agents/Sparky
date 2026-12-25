import type { EnvironmentId, OrchestrationV2ThreadShell } from "@sparky/contracts";
import type { TimestampFormat } from "@sparky/contracts/settings";
import { visibleThreadPullRequests } from "@sparky/shared/threadPullRequests";
import { mSource, msg } from "gt-react";
import {
  pickSnoozePreset as pickSharedSnoozePreset,
  resolveSnoozePresets as resolveSharedSnoozePresets,
  snoozeWakeLabel,
  type SnoozePreset,
} from "@sparky/client-runtime/state/thread-settled";

import type { MessageResolver } from "../i18n/messages";
import { getFormattingLocale } from "../i18n/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { serverEnvironment } from "../state/server";
import { formatShortTimestamp } from "../timestampFormat";
import { toastManager } from "./ui/toast";

export { snoozeWakeLabel, type SnoozePreset };

/** The snooze menu for a thread, from its environment's presets, read when the menu opens. */
export function resolveSnoozePresets(
  now: Date,
  timestampFormat: TimestampFormat,
  environmentId: EnvironmentId,
  resolve: MessageResolver = mSource,
): ReadonlyArray<SnoozePreset> {
  return resolveSharedSnoozePresets(now, snoozeOptions(timestampFormat, environmentId), resolve);
}

const PULL_REQUEST_SNOOZE_CAP_MS = 30 * 24 * 60 * 60 * 1000;

/** Offered only while the thread has an open pull request; the cap wakes it if none updates. */
export function pullRequestSnoozePresets(
  thread: Pick<OrchestrationV2ThreadShell, "pullRequests">,
  now: Date,
  resolve: MessageResolver = mSource,
): ReadonlyArray<SnoozePreset> {
  const open = visibleThreadPullRequests(thread.pullRequests ?? []).some(
    (link) => link.snapshot?.state === "open",
  );
  if (!open) return [];
  return [
    {
      id: "until-pull-request-update",
      label: resolve(msg("Until PR updates")),
      whenLabel: "",
      snoozedUntil: new Date(now.getTime() + PULL_REQUEST_SNOOZE_CAP_MS).toISOString(),
      untilPullRequestUpdate: true,
    },
  ];
}

/** A shown menu choice as picked; see the shared `pickSnoozePreset`. */
export function pickSnoozePreset(
  shown: ReadonlyArray<SnoozePreset>,
  id: string,
  timestampFormat: TimestampFormat,
  environmentId: EnvironmentId,
  resolve: MessageResolver = mSource,
): SnoozePreset | undefined {
  const picked = pickSharedSnoozePreset({
    shown,
    id,
    now: new Date(),
    ...snoozeOptions(timestampFormat, environmentId),
    resolve,
  });
  if (!picked) {
    toastManager.add({
      type: "warning",
      title: resolve(msg("Could not snooze thread")),
      description: resolve(msg("That snooze time has passed. Choose another time.")),
    });
  }
  return picked;
}

function snoozeOptions(timestampFormat: TimestampFormat, environmentId: EnvironmentId) {
  const locale = getFormattingLocale();
  const presets = appAtomRegistry.get(
    serverEnvironment.settingsValueAtom(environmentId),
  )?.snoozePresets;
  return {
    ...(presets ? { presets } : {}),
    formatTime: (date: Date) => formatShortTimestamp(date.toISOString(), timestampFormat, locale),
    locale,
  };
}
