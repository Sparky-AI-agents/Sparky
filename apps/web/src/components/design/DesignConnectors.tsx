import type { Design, DesignConnector, DesignVariationId, EnvironmentId } from "@sparky/contracts";
import { useGT } from "gt-react";
import { type PointerEvent, type ReactNode, useState } from "react";

import { designEnvironment } from "~/state/designs";
import { useAtomCommand } from "~/state/use-atom-command";

import {
  connectorRoute,
  type Frame,
  frameAt,
  layoutRows,
  type Point,
  roundedPath,
} from "./connectorRoutes";
import { frameName } from "./designAnnotation";

interface Draft {
  readonly from: Frame;
  readonly to: DesignVariationId | null;
  readonly pointer: Point;
}

const draftRoute = ({ from, pointer }: Draft): ReadonlyArray<Point> => {
  const start = { x: from.x + from.width, y: from.y + from.height / 2 };
  const turn = (start.x + pointer.x) / 2;
  return [start, { x: turn, y: start.y }, { x: turn, y: pointer.y }, pointer];
};

/** Drag it to another frame to connect the two. */
export function ConnectorHandle({ variationId }: { variationId: DesignVariationId }) {
  return (
    <div
      aria-hidden
      data-connect-from={variationId}
      className="absolute top-1/2 left-full z-10 flex size-6 -translate-1/2 cursor-crosshair items-center justify-center opacity-0 [scale:calc(1/var(--zoom))] group-hover/frame:opacity-100 pointer-coarse:opacity-100"
    >
      <div className="size-2.5 rounded-full border-2 border-blue-500 bg-background" />
    </div>
  );
}

/** Draws a design's connectors over its frames, and new ones as they are dragged from a handle. */
export function DesignConnectors({
  environmentId,
  design,
  canEdit,
  children,
}: {
  environmentId: EnvironmentId;
  design: Design;
  canEdit: boolean;
  children: ReactNode;
}) {
  const gt = useGT();
  const setConnector = useAtomCommand(designEnvironment.setConnector, { reportFailure: true });
  const [answer, setAnswer] = useState<Design | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  // A change answers with the new design before the panel has read it again.
  const saved =
    answer !== null && answer.revision > design.revision ? answer.connectors : design.connectors;
  const drafted = draft?.to ? { from: draft.from.id, to: draft.to } : null;
  const connectors = drafted
    ? [...saved.filter(({ from, to }) => from !== drafted.from || to !== drafted.to), drafted]
    : saved;
  const rows = layoutRows(design.pages);
  const names = new Map(
    design.pages.flatMap((page) =>
      page.variations.map((variation) => [variation.id, frameName(page, variation)] as const),
    ),
  );

  const change = async ({ from, to }: DesignConnector, connected: boolean) => {
    const result = await setConnector({
      environmentId,
      input: { designId: design.id, from, to, connected },
    });
    if (result._tag === "Success") setAnswer(result.value);
  };

  const dragTo = (from: Frame, event: PointerEvent<HTMLDivElement>): Draft => {
    const box = event.currentTarget.getBoundingClientRect();
    const zoom = box.width / event.currentTarget.offsetWidth;
    const pointer = {
      x: (event.clientX - box.left) / zoom,
      y: (event.clientY - box.top) / zoom,
    };
    const target = frameAt(rows, pointer);
    return { from, to: target && target.id !== from.id ? target.id : null, pointer };
  };

  return (
    <div
      className={draft ? "relative cursor-crosshair" : "relative"}
      onPointerDown={(event) => {
        const handle = (event.target as Element).closest<HTMLElement>("[data-connect-from]");
        const from = rows
          .flatMap(({ frames }) => frames)
          .find(({ id }) => id === handle?.dataset.connectFrom);
        if (!from || event.button !== 0) return;
        // The canvas would pan.
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        // A press that never moves connects nothing, even where the handle overlaps a neighbor.
        setDraft({ ...dragTo(from, event), to: null });
      }}
      onPointerMove={(event) => {
        if (draft && event.currentTarget.hasPointerCapture(event.pointerId)) {
          setDraft(dragTo(draft.from, event));
        }
      }}
      onPointerUp={async (event) => {
        if (!draft || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        if (drafted) await change(drafted, true);
        // Another drag may have started since.
        setDraft((current) => (current === draft ? null : current));
      }}
      onPointerCancel={() => setDraft(null)}
    >
      {children}
      <svg
        className="pointer-events-none absolute inset-0 size-full overflow-visible"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {connectors.map((connector) => {
          const route = connectorRoute(rows, connectors, connector);
          if (route === null) return null;
          const from = names.get(connector.from) ?? "";
          const to = names.get(connector.to) ?? "";
          return (
            <Connector
              key={`${connector.from} ${connector.to}`}
              route={route}
              label={gt`Connector from ${{ from }} to ${{ to }}`}
              onDelete={canEdit ? () => void change(connector, false) : undefined}
            />
          );
        })}
        {draft && !drafted ? <Connector route={draftRoute(draft)} /> : null}
      </svg>
    </div>
  );
}

/** Focus is what selects a connector, so a click, the Tab key and clicking away all work. */
function Connector({
  route,
  label,
  onDelete,
}: {
  route: ReadonlyArray<Point>;
  label?: string;
  onDelete?: (() => void) | undefined;
}) {
  const { d, tip, angle } = roundedPath(route);

  return (
    <g
      role="img"
      aria-label={label}
      aria-keyshortcuts={onDelete ? "Delete Backspace" : undefined}
      tabIndex={onDelete ? 0 : undefined}
      className="text-muted-foreground outline-none [--line:1.5px] hover:text-foreground hover:[--line:2.5px] focus:text-blue-500 focus:[--line:2.5px]"
      onKeyDown={(event) => {
        if (!onDelete || (event.key !== "Delete" && event.key !== "Backspace")) return;
        event.preventDefault();
        event.stopPropagation();
        onDelete();
      }}
    >
      {onDelete ? (
        <path
          d={d}
          stroke="transparent"
          pointerEvents="stroke"
          className="cursor-pointer [stroke-width:calc(12px/var(--zoom))]"
        />
      ) : null}
      <path d={d} className="[stroke-width:calc(var(--line)/var(--zoom))]" />
      <path
        d="M-8 -5L0 0L-8 5"
        className="[stroke-width:var(--line)]"
        style={{
          transform: `translate(${tip.x}px, ${tip.y}px) rotate(${angle}deg) scale(calc(1 / var(--zoom)))`,
        }}
      />
    </g>
  );
}
