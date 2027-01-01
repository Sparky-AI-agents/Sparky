import { useNavigate } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@sparky/contracts";
import { formatModelSlugName } from "@sparky/shared/model";
import { formatDuration } from "@sparky/shared/orchestrationTimingCopy";
import { part, plural, useGT, useMessages } from "gt-react";
import { useId, type ReactNode } from "react";

import { useOpenPrLink } from "../../lib/openPullRequestLink";
import {
  useAllEnvironmentShellsBootstrapped,
  useQuietThreadShell,
  useThreadCheckpointSummaries,
  useThreadVisibleTurnItems,
} from "../../state/entities";
import { useEnvironmentThread } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import {
  compareChangedFiles,
  compareDurationMs,
  compareReplyText,
  compareStatusOf,
} from "./threadCompare.logic";

export function ThreadCompareColumn(props: {
  readonly threadRef: ScopedThreadRef;
  readonly pickDisabled: boolean;
  readonly onPick: (threadRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const headingId = useId();
  const { threadRef, pickDisabled, onPick } = props;
  // Mounting the detail streams the thread's messages and checkpoints, so the reply fills in.
  useEnvironmentThread(threadRef.environmentId, threadRef.threadId);
  const shell = useQuietThreadShell(threadRef);
  const items = useThreadVisibleTurnItems(threadRef);
  const checkpoints = useThreadCheckpointSummaries(threadRef);
  const shellsReady = useAllEnvironmentShellsBootstrapped();
  const openPrLink = useOpenPrLink(threadRef);

  if (shell === null) {
    return (
      <section
        aria-labelledby={headingId}
        className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-4"
      >
        <h2 id={headingId} className="text-sm font-medium text-muted-foreground">
          {gt`Thread`}
        </h2>
        <p className="text-sm text-muted-foreground">
          {shellsReady ? gt`This thread is no longer available.` : gt`Loading…`}
        </p>
      </section>
    );
  }

  const status = compareStatusOf(shell);
  const waiting = shell.hasPendingUserInput || shell.hasPendingApprovals;
  const durationMs = compareDurationMs(shell);
  const reply = status === "finished" ? compareReplyText(items) : null;
  const changed = status === "finished" ? compareChangedFiles(checkpoints) : null;
  const pullRequest = shell.linkedPullRequest ?? shell.branchPullRequest ?? null;
  const statusText =
    status === "working"
      ? waiting
        ? gt`Waiting for you`
        : gt`Working`
      : status === "failed"
        ? gt`Failed`
        : status === "stopped"
          ? gt`Stopped`
          : gt`Finished`;

  let body: ReactNode;
  if (status === "working") {
    body = (
      <p className="text-sm text-muted-foreground">
        {gt`Still working. This fills in when it finishes.`}
      </p>
    );
  } else if (status === "failed") {
    body = (
      <p className="text-sm text-destructive">
        {shell.runtime?.lastError ?? gt`The run failed.`}
      </p>
    );
  } else if (status === "stopped") {
    body = <p className="text-sm text-muted-foreground">{gt`Stopped before it replied.`}</p>;
  } else if (reply === null) {
    body = <p className="text-sm text-muted-foreground">{gt`No reply yet.`}</p>;
  } else {
    body = (
      <ChatMarkdown
        text={reply}
        cwd={shell.worktreePath ?? undefined}
        threadRef={threadRef}
        className="min-w-0 text-sm"
      />
    );
  }

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4"
    >
      <header className="flex min-w-0 flex-col gap-1">
        <h2 id={headingId} dir="auto" className="truncate text-sm font-medium">
          {shell.title}
        </h2>
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {formatModelSlugName(shell.modelSelection.model)}
          {" · "}
          {statusText}
          {durationMs === null ? null : ` · ${formatDuration(durationMs, m)}`}
        </p>
      </header>
      <div className="min-w-0 flex-1">{body}</div>
      {changed === null ? null : (
        <p className="text-xs text-muted-foreground">
          {gt`${plural(
            { count: changed.count },
            {
              one: part`${{ count: changed.count }} file changed`,
              other: part`${{ count: changed.count }} files changed`,
            },
          )}`}
          {` · +${changed.additions} −${changed.deletions}`}
        </p>
      )}
      {pullRequest === null ? null : (
        <div className="flex">
          <Button
            variant="link"
            size="xs"
            onClick={(event) => {
              openPrLink(event, pullRequest.url, threadRef);
            }}
          >
            {gt`Pull request #${{ number: pullRequest.number }}`}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          aria-label={gt`Open thread: ${{ title: shell.title }}`}
          onClick={() => {
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(threadRef),
            });
          }}
        >
          {gt`Open thread`}
        </Button>
        <Button
          size="sm"
          disabled={pickDisabled}
          aria-label={gt`Pick this one: ${{ title: shell.title }}`}
          onClick={() => {
            onPick(threadRef);
          }}
        >
          {gt`Pick this one`}
        </Button>
      </div>
    </section>
  );
}
