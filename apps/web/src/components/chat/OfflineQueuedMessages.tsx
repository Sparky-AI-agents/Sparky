import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@sparky/contracts";
import { T } from "gt-react";

import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";

/** Messages kept on the device while the environment was unreachable, sent in order on reconnect. */
export function OfflineQueuedMessages({
  environmentId,
  threadId,
  onRestore,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onRestore: (text: string) => void;
}) {
  const queued = useAtomValue(threadEnvironment.queuedMessagesAtom(environmentId)).filter(
    (entry) => entry.input.threadId === threadId,
  );
  const cancelQueued = useOrchestrationCommand(threadEnvironment.cancelQueuedMessage, {
    reportFailure: false,
  });
  if (queued.length === 0) return null;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 pb-2">
      {queued.map((entry) => (
        <div
          key={entry.commandId}
          className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2 text-sm"
        >
          <span className="shrink-0 text-muted-foreground">
            <T>Queued until reconnected</T>
          </span>
          <span className="min-w-0 flex-1 truncate">{entry.input.text}</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              const result = await cancelQueued({
                environmentId,
                input: { threadId, commandId: entry.commandId },
              });
              // Sent already when the environment took it first; then there is nothing to restore.
              if (result._tag === "Success" && result.value) onRestore(entry.input.text);
            }}
          >
            <T>Cancel</T>
          </Button>
        </div>
      ))}
    </div>
  );
}
