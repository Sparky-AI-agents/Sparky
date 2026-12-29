import type { HtmlRenderReference } from "@sparky/shared/htmlRender";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import { EyeOffIcon, LayoutGridIcon } from "lucide-react";
import { use, useEffect, useState } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { textDirection } from "~/textDirection";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { HtmlRenderFrame } from "./HtmlRenderFrame";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

type HtmlAppRow = Extract<TimelineRow, { kind: "html-app" }>;

// A version whose page never reports a height must not keep the one before it on screen.
const VERSION_SWAP_TIMEOUT_MS = 5_000;

export function HtmlAppTimelineRow({ row }: { row: HtmlAppRow }) {
  const ctx = use(TimelineRowCtx);
  const appKey = `${ctx.routeThreadKey}:${row.app}`;
  const [hidden, setHidden] = useLocalStorage(
    `sparky:html-app-hidden:${appKey}`,
    false,
    Schema.Boolean,
  );
  if (hidden) {
    return (
      <div className="flex min-w-0 items-center gap-2 px-1 text-muted-foreground text-xs">
        <LayoutGridIcon className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate" dir={textDirection(row.title)}>
          {row.title}
        </span>
        <Button size="micro" variant="ghost" onClick={() => setHidden(false)}>
          <T>Show app</T>
        </Button>
      </div>
    );
  }
  if (row.page === null && !row.building) {
    return (
      <p className="min-w-0 truncate px-1 text-muted-foreground text-xs">
        <T>
          <Var>{row.title}</Var> was not finished
        </T>
      </p>
    );
  }
  return <HtmlAppVersions key={appKey} row={row} appKey={appKey} onHide={() => setHidden(true)} />;
}

/** Loads each new version beneath the one on screen and swaps once it has laid out. */
function HtmlAppVersions(props: {
  readonly row: HtmlAppRow;
  readonly appKey: string;
  readonly onHide: () => void;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const { row } = props;
  const { page } = row;
  const { onAnswerHtmlRender, onAppFullscreenChange } = ctx;
  const [shown, setShown] = useState<HtmlRenderReference | null>(page);
  const [fullscreen, setFullscreen] = useState(false);
  // A rewind can take back every version.
  if (page === null && shown !== null) setShown(null);
  // Swapping would close the full-screen view, so an update waits for it.
  const next =
    page !== null && page.attachmentId !== shown?.attachmentId && !fullscreen ? page : null;
  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- swaps in a version whose page never reports a height
  useEffect(() => {
    if (next === null) return;
    const timer = setTimeout(() => setShown(next), VERSION_SWAP_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [next]);
  const onFullscreenChange = (value: boolean) => {
    setFullscreen(value);
    onAppFullscreenChange(row.id, value);
  };

  return (
    <div className="html-preview-lane relative min-w-0 px-1">
      {shown === null ? (
        <div
          role="status"
          className="flex items-center justify-center gap-2 rounded-lg bg-muted/40 text-muted-foreground text-xs"
          style={{ height: row.height }}
        >
          <Spinner size="sm" aria-hidden="true" />
          <span className="min-w-0 truncate">
            <T>
              Building <Var>{row.title}</Var>
            </T>
          </span>
        </div>
      ) : null}
      {/* The shown version stays last and keeps its key, since moving a frame reloads it. */}
      {[next, shown].map((version) =>
        version === null ? null : (
          <div
            key={version.attachmentId}
            className={
              version === next
                ? "pointer-events-none absolute inset-0 overflow-hidden px-1 opacity-0"
                : undefined
            }
            inert={version === next}
          >
            <HtmlRenderFrame
              environmentId={ctx.activeThreadEnvironmentId}
              htmlRender={version}
              threadRef={ctx.threadRef ?? undefined}
              appKey={props.appKey}
              onFullscreenChange={onFullscreenChange}
              onReady={version === next ? () => setShown(version) : undefined}
              onAnswer={
                version === next || onAnswerHtmlRender === undefined
                  ? undefined
                  : (value, summary) =>
                      onAnswerHtmlRender(version, value, summary).catch((error: unknown) => {
                        toastManager.add({
                          type: "error",
                          title: gt`Message not sent`,
                          description: gt`The agent may still have messages from this app waiting. Try again in a moment.`,
                        });
                        throw error;
                      })
              }
              actions={
                <SharedTooltipTrigger
                  render={
                    <Button
                      aria-label={gt`Hide app`}
                      size="icon-xs"
                      variant="glass"
                      onClick={props.onHide}
                    />
                  }
                  label={<T>Hide app</T>}
                  side="left"
                >
                  <EyeOffIcon className="size-3.5" />
                </SharedTooltipTrigger>
              }
            />
          </div>
        ),
      )}
    </div>
  );
}
