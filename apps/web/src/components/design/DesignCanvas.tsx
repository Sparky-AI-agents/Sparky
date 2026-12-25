import { useGT } from "gt-react";
import { MaximizeIcon } from "lucide-react";
import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import { Button } from "../ui/button";

interface Point {
  readonly x: number;
  readonly y: number;
}

/** Where the content's top left corner sits in the canvas, and its scale. */
interface View extends Point {
  readonly zoom: number;
}

const FIT_PADDING = 48;
const DRAG_THRESHOLD = 4;

const clampZoom = (zoom: number) => Math.min(4, Math.max(0.02, zoom));

function fitView(canvas: HTMLElement, content: HTMLElement): View {
  const { offsetWidth: width, offsetHeight: height } = content;
  if (width === 0 || height === 0) return { x: 0, y: 0, zoom: 1 };
  const zoom = clampZoom(
    Math.min(
      1,
      (canvas.clientWidth - 2 * FIT_PADDING) / width,
      (canvas.clientHeight - 2 * FIT_PADDING) / height,
    ),
  );
  return {
    x: (canvas.clientWidth - width * zoom) / 2,
    y: (canvas.clientHeight - height * zoom) / 2,
    zoom,
  };
}

/** Moves what is under `from` to `to`, scaled around it. */
const moveView = (view: View, from: Point, to: Point, scale = 1): View => {
  const zoom = clampZoom(view.zoom * scale);
  const ratio = zoom / view.zoom;
  return { x: to.x - (from.x - view.x) * ratio, y: to.y - (from.y - view.y) * ratio, zoom };
};

const pointIn = (node: HTMLElement, event: { clientX: number; clientY: number }): Point => {
  const box = node.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
};

/** The middle of the pressed pointers, and how far apart two of them are. */
const gestureOf = (pointers: ReadonlyMap<number, Point>) => {
  const [first = { x: 0, y: 0 }, second = first] = [...pointers.values()];
  return {
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2,
    span: Math.hypot(first.x - second.x, first.y - second.y),
  };
};

/** Dots between 16 and 32 pixels apart at every zoom. */
const gridStep = (zoom: number) => 16 * 2 ** (((Math.log2(zoom) % 1) + 1) % 1);

/** An endless canvas: drag or scroll to pan, pinch or ctrl-scroll to zoom. */
export function DesignCanvas({ actions, children }: { actions: ReactNode; children: ReactNode }) {
  const gt = useGT();
  const [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 });
  const canvas = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const dragged = useRef(false);
  // Until the user moves the view, it keeps fitting new pages and a resized panel.
  const moved = useRef(false);

  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- fits the view to measured sizes, and listens for the wheel natively because React's listener cannot stop the browser's own zoom
  useEffect(() => {
    const node = canvas.current;
    const inner = content.current;
    if (!node || !inner) return;
    const observer = new ResizeObserver(() => {
      if (!moved.current) setView(fitView(node, inner));
    });
    observer.observe(node);
    observer.observe(inner);
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      moved.current = true;
      const at = pointIn(node, event);
      // Firefox counts lines for a mouse wheel.
      const unit = event.deltaMode === event.DOM_DELTA_LINE ? 16 : 1;
      if (event.ctrlKey || event.metaKey) {
        const delta = Math.max(-25, Math.min(25, event.deltaY * unit));
        setView((current) => moveView(current, at, at, Math.exp(-delta * 0.01)));
      } else {
        const to = { x: at.x - event.deltaX * unit, y: at.y - event.deltaY * unit };
        setView((current) => moveView(current, at, to));
      }
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      node.removeEventListener("wheel", onWheel);
    };
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    dragged.current = false;
    // A popup's events also bubble here through React, from outside this node.
    if (!event.currentTarget.contains(event.target as Node) || event.button !== 0) return;
    pointers.current.set(event.pointerId, pointIn(event.currentTarget, event));
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const pressed = pointers.current;
    const start = pressed.get(event.pointerId);
    if (!start) return;
    // The button can come up outside the canvas before a drag captures the pointer.
    if (event.buttons === 0) {
      pressed.delete(event.pointerId);
      return;
    }
    const point = pointIn(event.currentTarget, event);
    if (!dragged.current) {
      if (Math.hypot(point.x - start.x, point.y - start.y) < DRAG_THRESHOLD) return;
      dragged.current = true;
      moved.current = true;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const from = gestureOf(pressed);
    pressed.set(event.pointerId, point);
    const to = gestureOf(pressed);
    const scale = from.span > 0 ? to.span / from.span : 1;
    setView((current) => moveView(current, from, to, scale));
  };

  const release = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
  };

  const step = gridStep(view.zoom);

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={canvas}
        className="absolute inset-0 cursor-grab touch-none overflow-hidden bg-background bg-[radial-gradient(circle,color-mix(in_srgb,var(--foreground)_16%,transparent)_1px,transparent_1px)] select-none active:cursor-grabbing"
        style={{
          backgroundSize: `${step}px ${step}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={release}
        onPointerCancel={release}
        onClickCapture={(event) => {
          // The click that ends a drag must not also pick an element.
          if (dragged.current) event.stopPropagation();
        }}
      >
        <div
          ref={content}
          className="absolute top-0 left-0 w-max origin-top-left"
          style={
            {
              "--zoom": view.zoom,
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
            } as CSSProperties
          }
        >
          {children}
        </div>
      </div>
      <div className="pointer-events-none absolute inset-x-2 top-2 flex items-center gap-1 *:pointer-events-auto">
        {actions}
        <Button
          variant="glass"
          size="icon-xs"
          aria-label={gt`Zoom to fit`}
          title={gt`Zoom to fit`}
          onClick={() => {
            if (!canvas.current || !content.current) return;
            moved.current = false;
            setView(fitView(canvas.current, content.current));
          }}
        >
          <MaximizeIcon />
        </Button>
      </div>
    </div>
  );
}
