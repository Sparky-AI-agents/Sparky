import { scopedThreadKey } from "@sparky/client-runtime/environment";
import { isCommanderThread } from "@sparky/client-runtime/state/thread-settled";
import type { ScopedThreadRef } from "@sparky/contracts";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { part, plural, useGT } from "gt-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { useThreadActions } from "../../hooks/useThreadActions";
import { readLocalApi } from "../../localApi";
import { newMessageId } from "../../lib/utils";
import { readThreadShell, useQuietThreadShells } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { ThreadCompareColumn } from "./ThreadCompareColumn";
import { COMPARE_MIN_THREADS, compareRefsFromSearch, compareStatusOf } from "./threadCompare.logic";

export function ThreadComparePage() {
  const gt = useGT();
  const router = useRouter();
  const navigate = useNavigate();
  const refs = compareRefsFromSearch(useSearch({ from: "/_chat/compare" }));
  const shells = useQuietThreadShells();
  const { settleThread } = useThreadActions();
  const stopSession = useOrchestrationCommand(threadEnvironment.stopSession);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn);
  const [picking, setPicking] = useState(false);

  const unfinished = refs.filter((ref) => {
    const shell = shells.find(
      (thread) => thread.environmentId === ref.environmentId && thread.id === ref.threadId,
    );
    return shell !== undefined && compareStatusOf(shell) === "working";
  }).length;

  const goBack = () => {
    if (router.state.location.state.__TSR_index !== 0) {
      window.history.back();
      return;
    }
    const first = refs[0];
    if (first === undefined) {
      void navigate({ to: "/" });
      return;
    }
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(first) });
  };

  // Settles the other threads and leaves the winner open. Nothing is deleted.
  const settlePick = async (winner: ScopedThreadRef) => {
    const winnerShell = readThreadShell(winner);
    if (winnerShell === null) return;
    const others = refs
      .filter((ref) => scopedThreadKey(ref) !== scopedThreadKey(winner))
      .flatMap((ref) => {
        const shell = readThreadShell(ref);
        return shell !== null && shell.settledOverride !== "settled" && !isCommanderThread(shell)
          ? [{ ref, shell }]
          : [];
      });
    const running = others.filter(({ shell }) => compareStatusOf(shell) === "working");
    const question = [
      gt`${plural(
        { count: others.length },
        {
          one: part`Keep “${{ title: winnerShell.title }}” and settle the other thread?`,
          other: part`Keep “${{ title: winnerShell.title }}” and settle the other ${{ count: others.length }} threads?`,
        },
      )}`,
      running.length === 0
        ? null
        : gt`${plural(
            { count: running.length },
            {
              one: part`One is still running and will be stopped first.`,
              other: part`${{ count: running.length }} are still running and will be stopped first.`,
            },
          )}`,
      gt`Nothing is deleted. Files and branches stay as they are.`,
    ]
      .filter((line) => line !== null)
      .join("\n");
    if (others.length > 0 && (await readLocalApi()?.dialogs.confirm(question)) !== true) {
      return;
    }

    await Promise.all(
      running.map(({ ref }) =>
        stopSession({ environmentId: ref.environmentId, input: { threadId: ref.threadId } }),
      ),
    );
    await Promise.all(others.map(({ ref }) => settleThread(ref)));

    // A Commander that started the workers hears the result once, in its own thread.
    const commander = shells.find(
      (thread) =>
        isCommanderThread(thread) &&
        thread.id !== winner.threadId &&
        others.some(
          ({ shell }) =>
            shell.environmentId === thread.environmentId &&
            shell.group != null &&
            shell.group.id === thread.group?.id,
        ),
    );
    if (commander !== undefined) {
      await startTurn({
        environmentId: commander.environmentId,
        input: {
          threadId: commander.id,
          message: {
            messageId: newMessageId(),
            role: "user",
            // oxlint-disable-next-line sparky/no-untranslated-copy -- read by the agent, not the user
            text: `The user picked "${winnerShell.title}" after comparing your workers. The other threads were settled.`,
            attachments: [],
          },
          runtimeMode: commander.runtimeMode,
          interactionMode: commander.interactionMode,
          dispatchMode: "queue",
        },
      });
    }
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(winner) });
  };

  const pick = (winner: ScopedThreadRef) => {
    if (picking) return;
    setPicking(true);
    void settlePick(winner).finally(() => {
      setPicking(false);
    });
  };

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
          <WorkspacePageHeader electron={isElectron} className="relative bg-background">
            <WorkspaceBreadcrumb ariaLabel={gt`Compare threads breadcrumb`}>
              <WorkspaceBreadcrumbItem current>
                <h1 className="truncate">{gt`Compare threads`}</h1>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
            <div className="ml-auto">
              <Button variant="outline" size="sm" onClick={goBack}>
                {gt`Back`}
              </Button>
            </div>
          </WorkspacePageHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
              {refs.length < COMPARE_MIN_THREADS ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>{gt`Choose threads to compare`}</EmptyTitle>
                    <EmptyDescription>
                      {gt`Select two to four threads in the sidebar, then choose Compare.`}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <>
                  {unfinished === 0 ? null : (
                    <p role="status" className="text-sm text-muted-foreground">
                      {gt`${plural(
                        { count: unfinished },
                        {
                          one: part`One thread is still working. Picking now stops it.`,
                          other: part`${{ count: unfinished }} threads are still working. Picking now stops them.`,
                        },
                      )}`}
                    </p>
                  )}
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-3">
                    {refs.map((ref) => (
                      <ThreadCompareColumn
                        key={scopedThreadKey(ref)}
                        threadRef={ref}
                        pickDisabled={picking}
                        onPick={pick}
                      />
                    ))}
                  </div>
                </>
              )}
            </WorkspacePageContainer>
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
