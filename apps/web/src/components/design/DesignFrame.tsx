import type { DesignId, DesignVariation, EnvironmentId } from "@sparky/contracts";
import { T, useGT } from "gt-react";
import {
  type CSSProperties,
  type MouseEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import { useOwnerWindow } from "~/lib/ownerWindow";
import { randomUUID } from "~/lib/utils";
import { designEnvironment } from "~/state/designs";
import { useEnvironmentQuery } from "~/state/query";

import { Button } from "../ui/button";
import { Popover, PopoverPopup } from "../ui/popover";
import { Textarea } from "../ui/textarea";
import {
  designDocument,
  type FrameElement,
  type FrameRect,
  type FrameReply,
  type FrameRequest,
} from "./designDocument";
import { useKept } from "./useKept";

const OUTLINE = "pointer-events-none absolute outline-primary";
// The canvas scales its frames, so an outline divides that scale out to stay two pixels wide.
const outlineStyle = (rect: FrameRect): CSSProperties => ({
  left: rect.x,
  top: rect.y,
  width: rect.width,
  height: rect.height,
  outlineStyle: "solid",
  outlineWidth: "calc(2px / var(--zoom))",
});

export function DesignFrame({
  environmentId,
  designId,
  variation,
  onComment,
}: {
  environmentId: EnvironmentId;
  designId: DesignId;
  variation: DesignVariation;
  /** A null element is the whole page. Absent when this client may not write messages. */
  onComment?: ((element: FrameElement | null, comment: string) => void) | undefined;
}) {
  const gt = useGT();
  const ownerWindow = useOwnerWindow();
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
  const [hover, setHover] = useState<FrameElement | null>(null);
  const [picked, setPicked] = useState<{ readonly element: FrameElement | null } | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const lastHit = useRef(0);
  const pickingHit = useRef<number | null>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);

  const post = (request: FrameRequest) =>
    iframe.current?.contentWindow?.postMessage({ sparkyDesign: true, ...request }, "*");

  const receive = useEffectEvent((event: MessageEvent) => {
    if (event.source !== iframe.current?.contentWindow) return;
    const reply = event.data as FrameReply;
    if (reply.id === pickingHit.current) {
      pickingHit.current = null;
      setPicked({ element: reply.hit });
    } else if (reply.id === lastHit.current) {
      setHover(reply.hit);
    }
  });

  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- listens for the sandboxed frame's replies while it is mounted
  useEffect(() => {
    const listener = (event: MessageEvent) => receive(event);
    ownerWindow.addEventListener("message", listener);
    return () => ownerWindow.removeEventListener("message", listener);
  }, [ownerWindow]);

  const pointIn = (event: MouseEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const zoom = box.width / variation.width;
    return { x: (event.clientX - box.left) / zoom, y: (event.clientY - box.top) / zoom };
  };

  return (
    <div
      className="design-frame-edge relative bg-white"
      style={{ width: variation.width, height: variation.height }}
    >
      {srcDoc === undefined ? (
        <p className="p-8 text-4xl text-muted-foreground">{query.error}</p>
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
          className="pointer-events-none size-full border-0"
        />
      )}
      {onComment && srcDoc !== undefined ? (
        <button
          type="button"
          className="absolute inset-0 cursor-default"
          aria-label={gt`Comment on an element`}
          onKeyDown={(event) => {
            // Space is held to drag the canvas, so only Enter presses this button.
            if (event.key === " ") event.preventDefault();
          }}
          onPointerMove={(event) => {
            const queued = pointer.current !== null;
            pointer.current = pointIn(event);
            if (queued) return;
            requestAnimationFrame(() => {
              const point = pointer.current;
              pointer.current = null;
              if (point) post({ id: ++lastHit.current, ...point });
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
              setPicked({ element: null });
              return;
            }
            pickingHit.current = ++lastHit.current;
            post({ id: pickingHit.current, ...pointIn(event) });
          }}
        />
      ) : null}
      {hover ? <div className={OUTLINE} style={outlineStyle(hover.rect)} /> : null}
      {picked ? (
        <div
          ref={anchor}
          className={`${OUTLINE} bg-primary/10`}
          style={outlineStyle(
            picked.element?.rect ?? {
              x: 0,
              y: 0,
              width: variation.width,
              height: variation.height,
            },
          )}
        />
      ) : null}
      <Popover
        open={picked !== null}
        onOpenChange={(open) => {
          if (!open) setPicked(null);
        }}
      >
        <PopoverPopup anchor={anchor} side="right" align="start" width="sm" padding="compact">
          <CommentForm
            onCancel={() => setPicked(null)}
            onSubmit={(comment) => {
              onComment?.(picked?.element ?? null, comment);
              setPicked(null);
            }}
          />
        </PopoverPopup>
      </Popover>
    </div>
  );
}

function CommentForm({
  onCancel,
  onSubmit,
}: {
  onCancel: () => void;
  onSubmit: (comment: string) => void;
}) {
  const gt = useGT();
  const [comment, setComment] = useState("");
  const submit = () => {
    if (comment.trim()) onSubmit(comment.trim());
  };

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Textarea
        size="sm"
        maxLength={4000}
        aria-label={gt`Add a comment`}
        placeholder={gt`Add a comment`}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
      />
      <div className="flex justify-end gap-1">
        <Button type="button" variant="ghost" size="xs" onClick={onCancel}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" size="xs" disabled={comment.trim() === ""}>
          <T>Send</T>
        </Button>
      </div>
    </form>
  );
}
