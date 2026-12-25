import type { DesignConnector, DesignPage, DesignVariationId } from "@sparky/contracts";

/** The canvas lays pages and variations out with these gaps, and connectors run through them. */
export const PAGE_GAP = 160;
export const VARIATION_GAP = 64;

const CORNER_RADIUS = 16;
/** How far below a row its connectors turn, which keeps them off the names above the next row. */
const TURN = 56;
/** Moves the two connectors of a pair that point at each other apart. */
const LANE = 24;
const CLEARANCE = 8;
/** A connector may leave a frame's middle to run straight, but stays this far from its corners. */
const INSET = 32;

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Frame extends Point {
  readonly id: DesignVariationId;
  readonly width: number;
  readonly height: number;
}

interface Row {
  readonly bottom: number;
  readonly frames: ReadonlyArray<Frame>;
}

interface Place {
  readonly row: number;
  readonly column: number;
  readonly frame: Frame;
}

export function layoutRows(pages: ReadonlyArray<DesignPage>): ReadonlyArray<Row> {
  const rows: Array<Row> = [];
  let top = 0;
  for (const { variations } of pages) {
    const frames: Array<Frame> = [];
    let x = 0;
    for (const { id, width, height } of variations) {
      frames.push({ id, x, y: top, width, height });
      x += width + VARIATION_GAP;
    }
    const bottom = top + Math.max(0, ...variations.map(({ height }) => height));
    rows.push({ bottom, frames });
    top = bottom + PAGE_GAP;
  }
  return rows;
}

export const frameAt = (rows: ReadonlyArray<Row>, { x, y }: Point): Frame | undefined =>
  rows
    .flatMap(({ frames }) => frames)
    .find(
      (frame) =>
        x >= frame.x && x <= frame.x + frame.width && y >= frame.y && y <= frame.y + frame.height,
    );

function locate(rows: ReadonlyArray<Row>, id: DesignVariationId): Place | undefined {
  for (const [row, { frames }] of rows.entries()) {
    const column = frames.findIndex((frame) => frame.id === id);
    const frame = frames[column];
    if (frame) return { row, column, frame };
  }
  return undefined;
}

const middle = (frame: Frame) => frame.x + frame.width / 2;

/** From the earlier of two places to the later one, through the gaps between frames. */
function routeDown(
  rows: ReadonlyArray<Row>,
  { row: firstRow, column, frame: first }: Place,
  { row: lastRow, column: lastColumn, frame: last }: Place,
  lane: number,
): ReadonlyArray<Point> {
  if (firstRow === lastRow) {
    if (lastColumn === column + 1) {
      const y = first.y + Math.min(first.height, last.height) / 2 + lane;
      return [
        { x: first.x + first.width, y },
        { x: last.x, y },
      ];
    }
    const start = middle(first) + lane;
    const end = middle(last) - lane;
    const turn = rows[firstRow]!.bottom + TURN - lane;
    return [
      { x: start, y: first.y + first.height },
      { x: start, y: turn },
      { x: end, y: turn },
      { x: end, y: last.y + last.height },
    ];
  }

  const between = rows.slice(firstRow + 1, lastRow).flatMap(({ frames }) => frames);
  const anchor = (frame: Frame, x: number) =>
    x >= frame.x + INSET && x <= frame.x + frame.width - INSET ? x : middle(frame) + lane;
  const detour = (x: number) => Math.abs(anchor(first, x) - x) + Math.abs(anchor(last, x) - x);
  // Every row starts at the same left edge, so the way around it is always clear.
  const down = [
    middle(last) + lane,
    middle(first) + lane,
    ...between.flatMap((frame) => [
      frame.x - VARIATION_GAP / 2 + lane,
      frame.x + frame.width + VARIATION_GAP / 2 + lane,
    ]),
  ]
    .filter((x) =>
      between.every((frame) => x <= frame.x - CLEARANCE || x >= frame.x + frame.width + CLEARANCE),
    )
    .reduce((best, x) => (detour(x) < detour(best) ? x : best));
  const start = anchor(first, down);
  const end = anchor(last, down);
  const leave = rows[firstRow]!.bottom + TURN - lane * Math.sign(down - start);
  const arrive = rows[lastRow - 1]!.bottom + TURN - lane * Math.sign(end - down);
  return [
    { x: start, y: first.y + first.height },
    { x: start, y: leave },
    { x: down, y: leave },
    { x: down, y: arrive },
    { x: end, y: arrive },
    { x: end, y: last.y },
  ];
}

/** Null when either end is no longer on the canvas. */
export function connectorRoute(
  rows: ReadonlyArray<Row>,
  connectors: ReadonlyArray<DesignConnector>,
  { from, to }: DesignConnector,
): ReadonlyArray<Point> | null {
  const start = locate(rows, from);
  const end = locate(rows, to);
  if (!start || !end) return null;
  const forward = start.row === end.row ? start.column < end.column : start.row < end.row;
  const returns = connectors.some((other) => other.from === to && other.to === from);
  if (forward) return routeDown(rows, start, end, returns ? -LANE : 0);
  return routeDown(rows, end, start, returns ? LANE : 0).toReversed();
}

const length = (from: Point, to: Point) => Math.abs(to.x - from.x) + Math.abs(to.y - from.y);

const onOneLine = (a: Point, b: Point, c: Point) =>
  (a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y);

/** One path through the points with an arc at each corner, and where its arrowhead goes. */
export function roundedPath(points: ReadonlyArray<Point>) {
  const corners: Array<Point> = [];
  for (const point of points) {
    const last = corners.at(-1);
    if (last && length(last, point) === 0) continue;
    const before = corners.at(-2);
    if (before && last && onOneLine(before, last, point)) corners.pop();
    corners.push(point);
  }

  const start = corners[0]!;
  const tip = corners.at(-1)!;
  let d = `M${start.x} ${start.y}`;
  for (const [index, corner] of corners.entries()) {
    const before = corners[index - 1];
    const after = corners[index + 1];
    if (!before || !after) continue;
    const radius = Math.min(CORNER_RADIUS, length(before, corner) / 2, length(corner, after) / 2);
    const into = { x: Math.sign(corner.x - before.x), y: Math.sign(corner.y - before.y) };
    const out = { x: Math.sign(after.x - corner.x), y: Math.sign(after.y - corner.y) };
    const clockwise = into.x * out.y - into.y * out.x > 0 ? 1 : 0;
    d += `L${corner.x - into.x * radius} ${corner.y - into.y * radius}`;
    d += `A${radius} ${radius} 0 0 ${clockwise} ${corner.x + out.x * radius} ${corner.y + out.y * radius}`;
  }
  d += `L${tip.x} ${tip.y}`;

  const beforeTip = corners.at(-2) ?? tip;
  const angle = (Math.atan2(tip.y - beforeTip.y, tip.x - beforeTip.x) * 180) / Math.PI;
  return { d, tip, angle };
}
