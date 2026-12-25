import type {
  DesignComment,
  DesignId,
  DesignVariation,
  DesignVariationId,
  EnvironmentId,
} from "@sparky/contracts";
import { useGT } from "gt-react";
import { CopyPlusIcon, MessageSquareIcon, MessageSquarePlusIcon, Trash2Icon } from "lucide-react";
import { type MouseEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import { randomUUID } from "~/lib/utils";
import { designEnvironment } from "~/state/designs";
import { useEnvironmentQuery } from "~/state/query";

import { Button } from "../ui/button";
import {
  designDocument,
  type FrameElement,
  type FrameRect,
  type FrameReply,
  type FrameRequest,
} from "./designDocument";
import { useKept } from "./useKept";

/** What a comment is about: an element of a variation, or the whole page when the path is null. */
export interface DesignTarget {
  readonly variationId: DesignVariationId;
  readonly elementPath: string | null;
  readonly elementLabel: string | null;
}

const scaled = (rect: FrameRect, zoom: number) => ({
  left: rect.x * zoom,
  top: rect.y * zoom,
  width: rect.width * zoom,
  height: rect.height * zoom,
});

export function DesignFrame(props: {
  environmentId: EnvironmentId;
  designId: DesignId;
  variation: DesignVariation;
  zoom: number;
  /** This variation's comments, resolved ones included. */
  comments: ReadonlyArray<DesignComment>;
  target: DesignTarget | null;
  /** Absent when this client may not change designs. */
  onPick?: ((target: DesignTarget) => void) | undefined;
  onDuplicate?: (() => void) | undefined;
  onDelete?: (() => void) | undefined;
  onMissing: (variationId: DesignVariationId, paths: ReadonlyArray<string>) => void;
}) {
  const { environmentId, designId, variation, zoom, comments, onPick } = props;
  const gt = useGT();
  const query = useEnvironmentQuery(
    designEnvironment.source({
      environmentId,
      input: { designId, variationId: variation.id, revision: variation.revision },
    }),
  );
  const source = useKept(query.data, variation.id);
  const [nonce] = useState(() => randomUUID().replaceAll("-", ""));
  const srcDoc = source ? designDocument(source.html, source.css, nonce) : undefined;

  const iframe = useRef<HTMLIFrameElement>(null);
  const [loads, setLoads] = useState(0);
  const [rects, setRects] = useState<ReadonlyMap<string, FrameRect | null>>(new Map());
  const [hover, setHover] = useState<FrameElement | null>(null);
  const lastHit = useRef(0);
  const pickingHit = useRef<number | null>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);

  const selectedPath =
    props.target?.variationId === variation.id ? props.target.elementPath : null;
  const paths = new Set<string>();
  for (const comment of comments) {
    if (comment.elementPath !== null) paths.add(comment.elementPath);
  }
  if (selectedPath !== null) paths.add(selectedPath);
  const pathsKey = JSON.stringify([...paths]);

  const post = (request: FrameRequest) =>
    iframe.current?.contentWindow?.postMessage({ sparkyDesign: true, ...request }, "*");

  const receive = useEffectEvent((event: MessageEvent) => {
    if (event.source !== iframe.current?.contentWindow) return;
    const reply = event.data as FrameReply;
    if (reply.type === "ready") {
      setLoads((count) => count + 1);
    } else if (reply.type === "rects") {
      setRects(new Map(reply.paths.map((path, index) => [path, reply.rects[index] ?? null])));
      props.onMissing(
        variation.id,
        reply.paths.filter((_, index) => reply.rects[index] === null),
      );
    } else if (reply.id === pickingHit.current) {
      pickingHit.current = null;
      onPick?.({
        variationId: variation.id,
        elementPath: reply.hit?.path ?? null,
        elementLabel: reply.hit?.label ?? null,
      });
    } else if (reply.id === lastHit.current) {
      setHover(reply.hit);
    }
  });

  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- listens for the sandboxed frame's replies while it is mounted
  useEffect(() => {
    const listen = (event: MessageEvent) => receive(event);
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);

  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- asks the frame's document where the commented elements are each time it loads or the set changes
  useEffect(() => {
    if (loads === 0) return;
    iframe.current?.contentWindow?.postMessage(
      { sparkyDesign: true, type: "rects", paths: JSON.parse(pathsKey) },
      "*",
    );
  }, [loads, pathsKey]);

  const pointIn = (event: MouseEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - box.left) / zoom, y: (event.clientY - box.top) / zoom };
  };

  const selectedRect = selectedPath === null ? null : (rects.get(selectedPath) ?? null);
  const pageComments = comments.filter(
    (comment) => comment.elementPath === null && comment.resolvedAt === null,
  ).length;
  const width = variation.width * zoom;
  const height = variation.height * zoom;

  return (
    <div
      className="flex shrink-0 flex-col gap-1"
      style={{ width: Math.max(width, 160) }}
      data-variation-id={variation.id}
    >
      <div className="flex min-w-0 items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-xs">
          {variation.name}{" "}
          <span className="text-muted-foreground">
            {variation.width} × {variation.height}
          </span>
        </span>
        {pageComments > 0 ? (
          <span className="text-xs text-muted-foreground">{pageComments}</span>
        ) : null}
        {onPick ? (
          <Button
            variant="ghost"
            size="icon-micro"
            aria-label={gt`Comment on page`}
            title={gt`Comment on page`}
            onClick={() =>
              onPick({ variationId: variation.id, elementPath: null, elementLabel: null })
            }
          >
            <MessageSquarePlusIcon />
          </Button>
        ) : null}
        {props.onDuplicate ? (
          <Button
            variant="ghost"
            size="icon-micro"
            aria-label={gt`Add variation`}
            title={gt`Add variation`}
            onClick={props.onDuplicate}
          >
            <CopyPlusIcon />
          </Button>
        ) : null}
        {props.onDelete ? (
          <Button
            variant="ghost"
            size="icon-micro"
            aria-label={gt`Delete variation`}
            title={gt`Delete variation`}
            onClick={props.onDelete}
          >
            <Trash2Icon />
          </Button>
        ) : null}
      </div>
      <div
        className="relative overflow-hidden bg-white shadow-md"
        style={{ width, height }}
        data-design-frame
      >
        {srcDoc === undefined ? (
          <p className="p-2 text-xs text-neutral-500">{query.error}</p>
        ) : (
          // Scripts are allowed for the picker alone; without allow-same-origin the page cannot
          // reach this app, and the document's policy blocks every script of its own.
          <iframe
            ref={iframe}
            title={variation.name}
            sandbox="allow-scripts"
            loading="lazy"
            tabIndex={-1}
            srcDoc={srcDoc}
            className="pointer-events-none origin-top-left border-0"
            style={{
              width: variation.width,
              height: variation.height,
              transform: `scale(${zoom})`,
            }}
          />
        )}
        {onPick && srcDoc !== undefined ? (
          <button
            type="button"
            className="absolute inset-0 cursor-crosshair"
            aria-label={gt`Comment on an element`}
            onPointerMove={(event) => {
              const queued = pointer.current !== null;
              pointer.current = pointIn(event);
              if (queued) return;
              requestAnimationFrame(() => {
                const point = pointer.current;
                pointer.current = null;
                if (point) post({ type: "hit", id: ++lastHit.current, ...point });
              });
            }}
            onPointerLeave={() => {
              pointer.current = null;
              lastHit.current += 1;
              setHover(null);
            }}
            onClick={(event) => {
              // A keyboard press has no point to pick from, so it comments on the page.
              if (event.detail === 0) {
                onPick({ variationId: variation.id, elementPath: null, elementLabel: null });
                return;
              }
              pickingHit.current = ++lastHit.current;
              post({ type: "hit", id: pickingHit.current, ...pointIn(event) });
            }}
          />
        ) : null}
        {hover ? (
          <div
            className="pointer-events-none absolute border border-blue-500"
            style={scaled(hover.rect, zoom)}
          />
        ) : null}
        {selectedRect ? (
          <div
            className="pointer-events-none absolute border-2 border-blue-500 bg-blue-500/10"
            style={scaled(selectedRect, zoom)}
          />
        ) : null}
        {comments.map((comment) => {
          if (comment.elementPath === null || comment.resolvedAt !== null) return null;
          const rect = rects.get(comment.elementPath);
          if (!rect) return null;
          return (
            <button
              key={comment.id}
              type="button"
              className="absolute flex size-5 items-center justify-center rounded-full bg-blue-600 text-white shadow"
              style={{
                left: Math.max(0, Math.min(width - 20, (rect.x + rect.width) * zoom - 10)),
                top: Math.max(0, Math.min(height - 20, rect.y * zoom - 10)),
              }}
              aria-label={gt`Show comment`}
              onClick={() =>
                onPick?.({
                  variationId: variation.id,
                  elementPath: comment.elementPath,
                  elementLabel: comment.elementLabel,
                })
              }
            >
              <MessageSquareIcon className="size-3" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
