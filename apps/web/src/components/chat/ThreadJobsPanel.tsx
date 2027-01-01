import type { EnvironmentThreadShell } from "@sparky/client-runtime/state/models";
import { MessageId, type CommanderQuestion, type ScopedThreadRef } from "@sparky/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { useThreadShell, useVisibleThreadShells } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { randomUUID } from "~/lib/utils";
import { buildThreadRouteParams } from "~/threadRoutes";

import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { commanderWorkers, jobPullRequest, splitJobs, type JobStatus } from "./threadJobs.logic";

const STATUS_CLASS: Record<JobStatus, string> = {
  "needs-you": "font-medium text-info-foreground",
  failed: "font-medium text-destructive",
  "checks-failed": "font-medium text-destructive",
  working: "text-muted-foreground",
  checks: "text-muted-foreground",
  done: "text-muted-foreground",
};

/**
 * The job board: questions the Commander left for the user, and the worker threads it leads.
 * Nothing here is stored; it reads the Commander's questions and its group's threads.
 */
export function ThreadJobsPanel({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const navigate = useNavigate();
  const commander = useThreadShell(threadRef);
  const threads = useVisibleThreadShells();
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: true });
  const setQuestions = useOrchestrationCommand(threadEnvironment.setCommanderQuestions, {
    reportFailure: true,
  });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [doneOpen, setDoneOpen] = useState(false);
  if (commander == null) return null;

  const questions = commander.commanderQuestions ?? [];
  const { open, done } = splitJobs(commanderWorkers(commander, threads));

  const statusLabel = (status: JobStatus) => {
    switch (status) {
      case "needs-you":
        return gt`Needs you`;
      case "failed":
        return gt`Failed`;
      case "checks-failed":
        return gt`Checks failed`;
      case "working":
        return gt`Working`;
      case "checks":
        return gt`Waiting for checks`;
      case "done":
        return gt`Done`;
    }
  };

  const prStateLabel = (state: "open" | "closed" | "merged") => {
    switch (state) {
      case "open":
        return gt`open`;
      case "closed":
        return gt`closed`;
      case "merged":
        return gt`merged`;
    }
  };

  const closeQuestion = (id: string) =>
    setQuestions({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        questions: questions.filter((question) => question.id !== id),
      },
    });

  // The answer goes to the Commander as a normal message, queued behind its turn if it is busy.
  const answer = async (question: CommanderQuestion, text: string) => {
    if (busyId !== null) return;
    setBusyId(question.id);
    const sent = await startTurn({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        message: {
          messageId: MessageId.make(randomUUID()),
          role: "user",
          // oxlint-disable-next-line sparky/no-untranslated-copy -- read by the agent, not the user
          text: `Re: ${question.question}\nAnswer: ${text}`,
          attachments: [],
        },
        runtimeMode: commander.runtimeMode,
        interactionMode: commander.interactionMode,
        createdAt: new Date().toISOString(),
        dispatchMode: "auto",
      },
    });
    if (sent._tag === "Success") await closeQuestion(question.id);
    setBusyId(null);
  };

  const openJob = (thread: EnvironmentThreadShell) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({ environmentId: thread.environmentId, threadId: thread.id }),
    });

  const isEmpty = questions.length === 0 && open.length === 0 && done.length === 0;

  return (
    <div
      role="region"
      aria-label={gt`Jobs`}
      className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3"
    >
      {isEmpty ? (
        <p className="p-6 text-center text-sm text-muted-foreground">
          {gt`No questions or jobs yet.`}
        </p>
      ) : null}

      {questions.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">{gt`Waiting on you`}</h3>
          <ul className="flex flex-col gap-2">
            {questions.map((question) => (
              <QuestionCard
                key={question.id}
                question={question}
                busy={busyId !== null}
                onAnswer={(text) => void answer(question, text)}
                onDismiss={() => void closeQuestion(question.id)}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {open.length + done.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">{gt`Jobs`}</h3>
          <ul className="flex flex-col gap-2">
            {open.map(({ thread, status }) => {
              const pullRequest = jobPullRequest(thread);
              return (
                <li key={`${thread.environmentId}:${thread.id}`}>
                  <button
                    type="button"
                    onClick={() => openJob(thread)}
                    className="flex w-full min-w-0 flex-col gap-1 rounded-md border px-3 py-2 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
                  >
                    <span className="truncate text-sm">{thread.title}</span>
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs">
                      <span className={STATUS_CLASS[status]}>{statusLabel(status)}</span>
                      <span className="truncate text-muted-foreground">
                        {thread.modelSelection.model}
                      </span>
                      {pullRequest ? (
                        <span className="text-muted-foreground">
                          {`#${pullRequest.number}`}
                          {pullRequest.snapshot
                            ? ` ${prStateLabel(pullRequest.snapshot.state)}`
                            : ""}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {done.length > 0 ? (
        <section className="flex flex-col gap-2">
          <button
            type="button"
            aria-expanded={doneOpen}
            onClick={() => setDoneOpen(!doneOpen)}
            className="self-start rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
          >
            {gt`Done`} ({done.length})
          </button>
          {doneOpen ? (
            <ul className="flex flex-col gap-2">
              {done.map(({ thread }) => (
                <li key={`${thread.environmentId}:${thread.id}`}>
                  <button
                    type="button"
                    onClick={() => openJob(thread)}
                    className="flex w-full min-w-0 rounded-md border px-3 py-2 text-left text-sm text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
                  >
                    <span className="truncate">{thread.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function QuestionCard({
  question,
  busy,
  onAnswer,
  onDismiss,
}: {
  readonly question: CommanderQuestion;
  readonly busy: boolean;
  readonly onAnswer: (text: string) => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState("");
  const text = draft.trim();
  return (
    <li className="flex flex-col gap-2 rounded-md border px-3 py-2">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-sm break-words whitespace-pre-wrap">
          {question.question}
        </p>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={gt`Dismiss question`}
          disabled={busy}
          onClick={onDismiss}
        >
          <XIcon aria-hidden />
        </Button>
      </div>
      {question.choices.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {question.choices.map((choice) => (
            <Button
              key={choice}
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onAnswer(choice)}
            >
              {choice}
            </Button>
          ))}
        </div>
      ) : null}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (text !== "" && !busy) onAnswer(text);
        }}
      >
        <Input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={gt`Type another answer`}
          aria-label={gt`Another answer`}
          disabled={busy}
          className="min-w-0 flex-1"
        />
        <Button type="submit" variant="outline" size="sm" disabled={busy || text === ""}>
          {gt`Send`}
        </Button>
      </form>
    </li>
  );
}
