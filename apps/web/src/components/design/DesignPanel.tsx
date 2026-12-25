import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@sparky/client-runtime/state/models";
import type {
  Design,
  DesignComment,
  DesignSummary,
  DesignVariationId,
  EnvironmentId,
  ScopedThreadRef,
} from "@sparky/contracts";
import { hostedDesignLink } from "@sparky/shared/threadLinks";
import { msg, useGT } from "gt-react";
import { LinkIcon, MaximizeIcon, Trash2Icon, ZoomInIcon, ZoomOutIcon } from "lucide-react";
import { type PointerEvent, type ReactNode, useRef, useState } from "react";

import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { configuredHostedAppUrl } from "~/hostedPairing";
import { readLocalApi } from "~/localApi";
import { useRightPanelStore } from "~/rightPanelStore";
import { designEnvironment } from "~/state/designs";
import { useQuietThreadShellSelector } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";

import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { Toggle } from "../ui/toggle";
import { DesignFrame, type DesignTarget } from "./DesignFrame";
import { useKept } from "./useKept";

const clampZoom = (zoom: number) => Math.min(2, Math.max(0.05, zoom));

const selectProjectId = (shell: EnvironmentThreadShell | null) => shell?.projectId ?? null;

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

export default function DesignPanel({
  threadRef,
  designId,
}: {
  threadRef: ScopedThreadRef;
  designId: string | undefined;
}) {
  const gt = useGT();
  const environmentId = threadRef.environmentId;
  const projectId = useQuietThreadShellSelector(threadRef, selectProjectId);
  const list = useEnvironmentQuery(
    projectId === null
      ? null
      : designEnvironment.list({ environmentId, input: { projectId } }),
  );
  const designs = list.data?.designs ?? [];
  const summary = designs.find((design) => design.id === designId) ?? designs[0];

  if (summary === undefined) {
    if (list.error !== null) return <Notice>{list.error}</Notice>;
    return (
      <Notice>
        {list.data === null ? null : gt`No designs yet. Ask an agent to create one.`}
      </Notice>
    );
  }

  return (
    <DesignCanvas
      key={summary.id}
      threadRef={threadRef}
      environmentId={environmentId}
      summary={summary}
      designs={designs}
    />
  );
}

function DesignCanvas({
  threadRef,
  environmentId,
  summary,
  designs,
}: {
  threadRef: ScopedThreadRef;
  environmentId: EnvironmentId;
  summary: DesignSummary;
  designs: ReadonlyArray<DesignSummary>;
}) {
  const gt = useGT();
  const designId = summary.id;
  const query = useEnvironmentQuery(
    designEnvironment.design({
      environmentId,
      input: { designId, revision: summary.revision },
    }),
  );
  const design = useKept(query.data, designId);
  // Every change needs the same scope, so one answer covers them all.
  const canEdit = useAtomValue(designEnvironment.addComment.permissionAtom(environmentId));
  const remove = useAtomCommand(designEnvironment.remove, { reportFailure: true });
  const duplicateVariation = useAtomCommand(designEnvironment.duplicateVariation, {
    reportFailure: true,
  });
  const deleteVariation = useAtomCommand(designEnvironment.deleteVariation, {
    reportFailure: true,
  });
  const addComment = useAtomCommand(designEnvironment.addComment, { reportFailure: true });
  const setCommentResolved = useAtomCommand(designEnvironment.setCommentResolved, {
    reportFailure: true,
  });

  const [zoom, setZoom] = useState(0.25);
  const [target, setTarget] = useState<DesignTarget | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [missing, setMissing] = useState<ReadonlyMap<DesignVariationId, ReadonlySet<string>>>(
    new Map(),
  );
  const canvas = useRef<HTMLDivElement | null>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  // A native listener, because React's wheel listener cannot stop the browser's own zoom.
  const attachCanvas = (node: HTMLDivElement) => {
    canvas.current = node;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const delta = Math.max(-25, Math.min(25, event.deltaY));
      setZoom((current) => clampZoom(current * Math.exp(-delta * 0.01)));
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      canvas.current = null;
      node.removeEventListener("wheel", onWheel);
    };
  };

  const zoomToFit = (pages: Design["pages"]) => {
    const node = canvas.current;
    if (!node) return;
    const fits = pages.map((page) => {
      const gaps = 32 + 16 * (page.variations.length - 1);
      const content = page.variations.reduce((total, variation) => total + variation.width, 0);
      return (node.clientWidth - gaps) / content;
    });
    setZoom(clampZoom(Math.min(1, ...fits)));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    if ((event.target as Element).closest("button, [data-design-frame]")) return;
    const node = event.currentTarget;
    pan.current = {
      x: event.clientX,
      y: event.clientY,
      left: node.scrollLeft,
      top: node.scrollTop,
    };
    node.setPointerCapture(event.pointerId);
  };

  const onMissing = (variationId: DesignVariationId, paths: ReadonlyArray<string>) =>
    setMissing((current) => {
      const previous = current.get(variationId);
      const unchanged =
        (previous?.size ?? 0) === paths.length && paths.every((path) => previous?.has(path));
      return unchanged ? current : new Map(current).set(variationId, new Set(paths));
    });

  const confirmed = async (message: string) =>
    (await readLocalApi()?.dialogs.confirm(message, { variant: "destructive" })) === true;

  if (design === null) return query.error === null ? null : <Notice>{query.error}</Notice>;

  const comments = design.comments.filter(
    (comment) => showResolved || comment.resolvedAt === null,
  );

  const locationOf = (variationId: DesignVariationId) => {
    for (const page of design.pages) {
      const variation = page.variations.find((entry) => entry.id === variationId);
      if (variation) return `${page.name} · ${variation.name}`;
    }
    return "";
  };

  const showComment = (comment: DesignComment) => {
    setTarget({
      variationId: comment.variationId,
      elementPath: comment.elementPath,
      elementLabel: comment.elementLabel,
    });
    canvas.current
      ?.querySelector(`[data-variation-id="${CSS.escape(comment.variationId)}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || target === null) return;
        event.stopPropagation();
        setTarget(null);
      }}
    >
      <div className="flex items-center gap-1 border-b px-2 py-1">
        <Select
          value={designId}
          onValueChange={(value) => {
            if (value) useRightPanelStore.getState().selectDesign(threadRef, value);
          }}
        >
          <SelectTrigger size="xs" className="min-w-0 flex-1" aria-label={gt`Design`}>
            <SelectValue>{summary.title}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {designs.map((entry) => (
              <SelectItem key={entry.id} value={entry.id}>
                {entry.title}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Button
          variant="ghost"
          size="icon-micro"
          aria-label={gt`Zoom out`}
          title={gt`Zoom out`}
          onClick={() => setZoom((current) => clampZoom(current / 1.25))}
        >
          <ZoomOutIcon />
        </Button>
        <span className="w-10 text-center text-xs text-muted-foreground tabular-nums">
          {Math.round(zoom * 100)}%
        </span>
        <Button
          variant="ghost"
          size="icon-micro"
          aria-label={gt`Zoom in`}
          title={gt`Zoom in`}
          onClick={() => setZoom((current) => clampZoom(current * 1.25))}
        >
          <ZoomInIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon-micro"
          aria-label={gt`Zoom to fit`}
          title={gt`Zoom to fit`}
          onClick={() => zoomToFit(design.pages)}
        >
          <MaximizeIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon-micro"
          aria-label={gt`Copy link`}
          title={gt`Copy link`}
          onClick={() =>
            void writeTextToClipboard(
              hostedDesignLink(threadRef, designId, configuredHostedAppUrl()),
              {
                target: "link",
                unavailableMessage: msg("Clipboard API is unavailable while copying link."),
                failureMessage: msg("Failed to copy link to the clipboard."),
              },
            )
          }
        >
          <LinkIcon />
        </Button>
        {canEdit ? (
          <Button
            variant="ghost"
            size="icon-micro"
            aria-label={gt`Delete design`}
            title={gt`Delete design`}
            onClick={async () => {
              if (await confirmed(gt`Delete this design and its comments?`)) {
                await remove({ environmentId, input: { designId } });
              }
            }}
          >
            <Trash2Icon />
          </Button>
        ) : null}
      </div>

      <div
        ref={attachCanvas}
        className="min-h-0 flex-1 cursor-grab overflow-auto bg-muted/40 active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={(event) => {
          const start = pan.current;
          if (!start) return;
          event.currentTarget.scrollLeft = start.left - (event.clientX - start.x);
          event.currentTarget.scrollTop = start.top - (event.clientY - start.y);
        }}
        onLostPointerCapture={() => {
          pan.current = null;
        }}
      >
        {design.pages.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">{gt`No pages yet.`}</p>
        ) : null}
        <div className="flex w-max flex-col gap-8 p-4">
          {design.pages.map((page) => (
            <section key={page.id} className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">{page.name}</h3>
              <div className="flex items-start gap-4">
                {page.variations.map((variation) => (
                  <DesignFrame
                    key={variation.id}
                    environmentId={environmentId}
                    designId={designId}
                    variation={variation}
                    zoom={zoom}
                    comments={design.comments.filter(
                      (comment) => comment.variationId === variation.id,
                    )}
                    target={target}
                    onPick={canEdit ? setTarget : undefined}
                    onDuplicate={
                      canEdit
                        ? () =>
                            void duplicateVariation({
                              environmentId,
                              input: { designId, variationId: variation.id },
                            })
                        : undefined
                    }
                    onDelete={
                      canEdit
                        ? async () => {
                            if (await confirmed(gt`Delete this variation and its comments?`)) {
                              await deleteVariation({
                                environmentId,
                                input: { designId, variationId: variation.id },
                              });
                            }
                          }
                        : undefined
                    }
                    onMissing={onMissing}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>

      <div className="flex max-h-2/5 flex-col gap-2 overflow-y-auto border-t p-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">{gt`Comments`}</h3>
          <Toggle size="compact" pressed={showResolved} onPressedChange={setShowResolved}>
            {gt`Show resolved`}
          </Toggle>
        </div>
        {target ? (
          <CommentComposer
            about={`${locationOf(target.variationId)} · ${target.elementLabel ?? gt`Whole page`}`}
            onCancel={() => setTarget(null)}
            onSubmit={async (body) => {
              const result = await addComment({
                environmentId,
                input: { designId, ...target, body },
              });
              return result._tag === "Success";
            }}
          />
        ) : null}
        {comments.length === 0 && !target ? (
          <p className="text-sm text-muted-foreground">
            {gt`No comments yet. Click an element to add one.`}
          </p>
        ) : null}
        <ul className="flex flex-col gap-1">
          {comments.map((comment) => (
            <li key={comment.id} className="flex items-start gap-2 rounded-md border p-2">
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => showComment(comment)}
              >
                <span className="block truncate text-xs text-muted-foreground">
                  {locationOf(comment.variationId)} · {comment.elementLabel ?? gt`Whole page`}
                </span>
                <span className="block text-sm whitespace-pre-wrap">{comment.body}</span>
                {comment.elementPath !== null &&
                missing.get(comment.variationId)?.has(comment.elementPath) ? (
                  <span className="block text-xs text-muted-foreground">
                    {gt`Element not found`}
                  </span>
                ) : null}
              </button>
              {canEdit ? (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    void setCommentResolved({
                      environmentId,
                      input: {
                        designId,
                        commentId: comment.id,
                        resolved: comment.resolvedAt === null,
                      },
                    })
                  }
                >
                  {comment.resolvedAt === null ? gt`Resolve` : gt`Reopen`}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function CommentComposer({
  about,
  onCancel,
  onSubmit,
}: {
  about: string;
  onCancel: () => void;
  onSubmit: (body: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const submit = async () => {
    const text = body.trim();
    if (!text || sending) return;
    setSending(true);
    if (await onSubmit(text)) {
      setBody("");
      onCancel();
    }
    setSending(false);
  };

  return (
    <form
      className="flex flex-col gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <span className="truncate text-xs text-muted-foreground">{about}</span>
      <Textarea
        size="sm"
        autoFocus
        maxLength={4000}
        aria-label={gt`Add a comment`}
        placeholder={gt`Add a comment`}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void submit();
          }
        }}
      />
      <div className="flex justify-end gap-1">
        <Button type="button" variant="ghost" size="xs" onClick={onCancel}>
          {gt`Cancel`}
        </Button>
        <Button type="submit" size="xs" disabled={sending || body.trim() === ""}>
          {gt`Comment`}
        </Button>
      </div>
    </form>
  );
}
