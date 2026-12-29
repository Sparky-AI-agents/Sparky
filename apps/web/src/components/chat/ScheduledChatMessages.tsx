import type { EnvironmentId, ScheduledTask, ThreadId } from "@sparky/contracts";
import { isWaitingChatMessage } from "@sparky/contracts";
import { errorDisplayMessage } from "@sparky/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@sparky/client-runtime/state/runtime";
import { msg, T, useGT, useMessages } from "gt-react";
import { ArrowUpIcon, ClockIcon, PencilIcon, XIcon } from "lucide-react";
import { memo, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatShortTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

/** Messages a chat has scheduled and not yet sent, above its composer. */
export const ScheduledChatMessages = memo(function ScheduledChatMessages(props: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  onRestore: (text: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} }),
    messages,
  );
  const waiting = (tasksQuery.data?.tasks ?? [])
    .filter((task) => task.threadId === props.threadId && isWaitingChatMessage(task))
    .sort((left, right) => (left.nextRunAt ?? "").localeCompare(right.nextRunAt ?? ""));
  if (waiting.length === 0) return null;
  return (
    <section
      aria-label={gt`Scheduled messages`}
      data-scheduled-chat-messages="true"
      className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col items-end gap-3 pb-3"
    >
      {waiting.map((task) => (
        <ScheduledChatMessage
          key={task.id}
          environmentId={props.environmentId}
          task={task}
          onRestore={props.onRestore}
        />
      ))}
    </section>
  );
});

function ScheduledChatMessage(props: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
  readonly onRestore: (text: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "scheduled chat message send now",
    reportFailure: false,
  });
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "scheduled chat message cancel",
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const { task } = props;
  const failed = task.lastRunStatus === "failed";
  const when = task.nextRunAt ? formatShortTimestamp(task.nextRunAt, timestampFormat, locale) : "";

  const reportFailure = (title: string, error: unknown) => {
    toastManager.add({
      type: "error",
      title,
      description: errorDisplayMessage(error, messages) ?? messages(msg("An error occurred.")),
    });
  };

  const sendNow = async () => {
    setBusy(true);
    const result = await runNow({ environmentId: props.environmentId, input: { id: task.id } });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(gt`Could not send message`, squashAtomCommandFailure(result));
    }
  };

  const cancel = async () => {
    setBusy(true);
    const result = await remove({ environmentId: props.environmentId, input: { id: task.id } });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(gt`Could not cancel message`, squashAtomCommandFailure(result));
    }
  };

  // Edit cancels the scheduled send first, so the text cannot go out twice.
  const edit = async () => {
    setBusy(true);
    const result = await remove({ environmentId: props.environmentId, input: { id: task.id } });
    setBusy(false);
    if (result._tag === "Success") props.onRestore(task.prompt);
    else if (!isAtomCommandInterrupted(result)) {
      reportFailure(gt`Could not edit message`, squashAtomCommandFailure(result));
    }
  };

  return (
    <div className="group/scheduled flex w-full flex-col items-end gap-1">
      {/* Dashed and unfilled, like a queued message: it has not been sent yet. */}
      <div className="flex min-w-0 max-w-[80%] flex-col rounded-2xl border border-dashed border-muted-foreground/40 px-3 py-2 text-sm text-muted-foreground">
        <p className="whitespace-pre-wrap wrap-anywhere">{task.prompt}</p>
      </div>
      <div className="flex items-center gap-0.5 pe-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1 px-1">
          <ClockIcon aria-hidden className="size-3" />
          {failed
            ? gt`Not sent: ${{ reason: task.lastRunError ?? "" }}`
            : gt`Sends at ${{ time: when }}`}
        </span>
        <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => void sendNow()}>
          <ArrowUpIcon />
          <T>Send now</T>
        </Button>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Edit scheduled message`}
          disabled={busy}
          onClick={() => void edit()}
        >
          <PencilIcon />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Cancel scheduled message`}
          disabled={busy}
          onClick={() => void cancel()}
        >
          <XIcon />
        </Button>
      </div>
    </div>
  );
}
