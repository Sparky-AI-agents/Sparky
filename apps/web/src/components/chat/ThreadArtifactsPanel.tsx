import type { ScopedThreadRef } from "@sparky/contracts";
import { useGT } from "gt-react";
import { CopyIcon, XIcon } from "lucide-react";

import { useOpenInSystemBrowser } from "~/browser/useOpenInSystemBrowser";
import { RelativeTime } from "~/components/RelativeTime";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useQuietThreadProjection, useThreadError, useThreadStatus } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";

import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

/** Claude artifacts this thread published, or its subagents did, newest first. */
export function ThreadArtifactsPanel({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const artifacts = useQuietThreadProjection(threadRef)?.projection?.thread.artifacts ?? [];
  const status = useThreadStatus(threadRef);
  const error = useThreadError(threadRef);
  const openUrl = useOpenInSystemBrowser(threadRef.environmentId);
  const remove = useAtomCommand(threadEnvironment.removeArtifact, { reportFailure: true });
  const rows = artifacts.toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));

  if (rows.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
        {error !== null ? (
          error.message
        ) : status === "empty" || status === "synchronizing" ? (
          <Spinner size="lg" tone="muted" />
        ) : (
          gt`No artifacts yet.`
        )}
      </div>
    );
  }

  return (
    <ul className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2">
      {rows.map((artifact) => (
        <li
          key={artifact.artifactId}
          className="group flex items-center gap-1 rounded-md px-2 py-1.5 hover:bg-accent/50"
        >
          <button
            type="button"
            className="min-w-0 flex-1 text-left"
            onClick={() => void openUrl(artifact.url)}
          >
            <span className="block truncate text-sm">{artifact.title}</span>
            <span className="block truncate text-xs text-muted-foreground">
              <RelativeTime timestamp={artifact.updatedAt} />
            </span>
          </button>
          <Button
            variant="ghost"
            size="icon-micro"
            aria-label={gt`Copy link`}
            title={gt`Copy link`}
            onClick={() => void writeTextToClipboard(artifact.url)}
          >
            <CopyIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon-micro"
            aria-label={gt`Remove from Artifacts`}
            title={gt`Remove from Artifacts`}
            onClick={() =>
              void remove({
                environmentId: threadRef.environmentId,
                input: { threadId: threadRef.threadId, artifactId: artifact.artifactId },
              })
            }
          >
            <XIcon />
          </Button>
        </li>
      ))}
    </ul>
  );
}
