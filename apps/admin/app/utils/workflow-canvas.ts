import type { Status, StatusCategory } from '@tasuke/sdk';
import { CATEGORY_ORDER, statusGroups } from './product-config';
import { edgeKey } from './workflow-editor';
import type { Edge } from './workflow-editor';

/**
 * The geometry of the workflow canvas (ADR-0088) as plain data: where each status sits and how each step is drawn. The layout is automatic and the same for the same graph, whatever order the
 * catalogue or the draft come in: one column per status category in the order a ticket travels, one row per status in the order of the catalogue (`statusGroups`), and nothing is ever moved
 * by hand or kept. A step is drawn so that it never crosses a node: to the next column as a curve through the gutter between them, inside a column as a bulge to one side (down on the right,
 * up on the left, so the two directions between two statuses never share a line), back to an earlier column along a lane above the nodes and across several columns along a lane below them.
 * Lanes are packed: two steps share a lane only when they do not overlap. What cannot be drawn (a step to or from a status that is not on the canvas, or from a status to itself) is listed.
 */
export const CANVAS = {
  padding: 24,
  columnWidth: 220,
  nodeWidth: 156,
  nodeHeight: 48,
  rowPitch: 88,
  header: 32,
  laneGap: 20,
  laneMargin: 16,
} as const;

/** Half the free space between two nodes of neighbouring columns: the gutter where steps turn. */
const GUTTER = (CANVAS.columnWidth - CANVAS.nodeWidth) / 2;

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface CanvasColumn {
  readonly category: StatusCategory;
  /** The centre of the column, where its title goes. */
  readonly x: number;
  readonly y: number;
}

export interface CanvasNode {
  readonly statusId: string;
  readonly category: StatusCategory;
  readonly archived: boolean;
  readonly column: number;
  readonly row: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type CanvasEdgeKind = 'adjacent' | 'same-column' | 'back' | 'skip';

export interface CanvasEdge {
  readonly key: string;
  readonly fromStatusId: string;
  readonly toStatusId: string;
  readonly kind: CanvasEdgeKind;
  readonly start: Point;
  readonly end: Point;
  /** An SVG path from `start` to `end`. */
  readonly path: string;
  /** Where the label of the step goes, on its line. */
  readonly label: Point;
}

export interface CanvasLayout {
  readonly width: number;
  readonly height: number;
  readonly columns: readonly CanvasColumn[];
  readonly nodes: readonly CanvasNode[];
  readonly edges: readonly CanvasEdge[];
  readonly unplaced: readonly Edge[];
}

type Side = 'left' | 'right';

interface Route {
  readonly edge: Edge;
  readonly from: CanvasNode;
  readonly to: CanvasNode;
  readonly kind: CanvasEdgeKind;
  readonly startSide: Side;
  readonly endSide: Side;
}

const compareNodes = (a: CanvasNode, b: CanvasNode): number => a.column - b.column || a.row - b.row;

function kindOf(from: CanvasNode, to: CanvasNode): CanvasEdgeKind {
  if (from.column === to.column) return 'same-column';
  if (to.column < from.column) return 'back';
  return to.column === from.column + 1 ? 'adjacent' : 'skip';
}

function sidesOf(kind: CanvasEdgeKind, from: CanvasNode, to: CanvasNode): readonly [Side, Side] {
  switch (kind) {
    case 'adjacent':
    case 'skip':
      return ['right', 'left'];
    case 'back':
      return ['left', 'right'];
    case 'same-column':
      return to.row > from.row ? ['right', 'right'] : ['left', 'left'];
  }
}

const sideX = (node: CanvasNode, side: Side): number => (side === 'left' ? node.x : node.x + node.width);
/** How far into its gutter a lane runs, so steps on different lanes do not share the vertical stretch. */
const gutterOffset = (lane: number): number => 8 + (lane % 4) * 6;
const fmt = (n: number): string => String(Math.round(n * 100) / 100);
const bezierMid = (p0: Point, p1: Point, p2: Point, p3: Point): Point => ({ x: (p0.x + 3 * p1.x + 3 * p2.x + p3.x) / 8, y: (p0.y + 3 * p1.y + 3 * p2.y + p3.y) / 8 });

/** Greedy interval packing: each range takes the first lane whose last range ends before it starts, so overlapping ranges get different lanes. */
function packLanes(ranges: ReadonlyArray<{ readonly key: string; readonly low: number; readonly high: number }>): Map<string, number> {
  const ends: number[] = [];
  const lanes = new Map<string, number>();
  for (const range of [...ranges].sort((a, b) => a.low - b.low || a.high - b.high || a.key.localeCompare(b.key))) {
    let lane = ends.findIndex((end) => end < range.low);
    if (lane === -1) lane = ends.length;
    ends[lane] = range.high;
    lanes.set(range.key, lane);
  }
  return lanes;
}

export function canvasLayout(statuses: readonly Status[], edges: readonly Edge[]): CanvasLayout {
  const leaving = new Set(edges.map((edge) => edge.fromStatusId));
  const groups = statusGroups(statuses).map((group) => group.statuses.filter((status) => !status.archived || leaving.has(status.id)));
  const rows = Math.max(1, ...groups.map((group) => group.length));

  const sorted = [...edges].sort((a, b) => edgeKey(a.fromStatusId, a.toStatusId).localeCompare(edgeKey(b.fromStatusId, b.toStatusId)));
  // Positions without the lanes first: lanes are counted from the columns and rows only.
  const draft = new Map<string, Omit<CanvasNode, 'y'>>();
  groups.forEach((group, column) =>
    group.forEach((status, row) =>
      draft.set(status.id, {
        statusId: status.id,
        category: status.category,
        archived: status.archived,
        column,
        row,
        x: CANVAS.padding + column * CANVAS.columnWidth + GUTTER,
        width: CANVAS.nodeWidth,
        height: CANVAS.nodeHeight,
      }),
    ),
  );

  const unplaced: Edge[] = [];
  const pending: Array<{ edge: Edge; from: Omit<CanvasNode, 'y'>; to: Omit<CanvasNode, 'y'> }> = [];
  for (const edge of sorted) {
    const from = draft.get(edge.fromStatusId);
    const to = draft.get(edge.toStatusId);
    if (from === undefined || to === undefined || from === to) unplaced.push(edge);
    else pending.push({ edge, from, to });
  }

  // Lanes: back steps run from the left gutter of their origin to the right gutter of their target, steps that skip columns from the right gutter of the origin to the left gutter of the target.
  const keyOf = (edge: Edge): string => edgeKey(edge.fromStatusId, edge.toStatusId);
  const backRanges = pending.filter(({ from, to }) => to.column < from.column).map(({ edge, from, to }) => ({ key: keyOf(edge), low: to.column * 2 + 1, high: from.column * 2 }));
  const skipRanges = pending.filter(({ from, to }) => to.column > from.column + 1).map(({ edge, from, to }) => ({ key: keyOf(edge), low: from.column * 2 + 1, high: to.column * 2 }));
  const topLanes = packLanes(backRanges);
  const bottomLanes = packLanes(skipRanges);
  const topCount = Math.max(0, ...topLanes.values()) + (topLanes.size > 0 ? 1 : 0);
  const bottomCount = Math.max(0, ...bottomLanes.values()) + (bottomLanes.size > 0 ? 1 : 0);

  const lanesTop = CANVAS.padding + CANVAS.header;
  const nodesTop = lanesTop + topCount * CANVAS.laneGap + CANVAS.laneMargin;
  const nodesBottom = nodesTop + (rows - 1) * CANVAS.rowPitch + CANVAS.nodeHeight + CANVAS.laneMargin;
  const width = CANVAS.padding * 2 + CANVAS.columnWidth * CATEGORY_ORDER.length;
  const height = nodesBottom + bottomCount * CANVAS.laneGap + CANVAS.padding;

  const nodes = new Map<string, CanvasNode>();
  for (const [id, node] of draft) nodes.set(id, { ...node, y: nodesTop + node.row * CANVAS.rowPitch });
  const placed = (node: Omit<CanvasNode, 'y'>): CanvasNode => nodes.get(node.statusId) as CanvasNode;

  const routes: Route[] = pending.map(({ edge, from, to }) => {
    const [a, b] = [placed(from), placed(to)];
    const kind = kindOf(a, b);
    const [startSide, endSide] = sidesOf(kind, a, b);
    return { edge, from: a, to: b, kind, startSide, endSide };
  });

  // Ports: the ends that meet on one side of a node are spread along it, ordered by where the other end is, so lines leave and arrive side by side instead of on top of each other.
  const laneY = (route: Route): number | undefined => {
    const key = keyOf(route.edge);
    if (route.kind === 'back') return lanesTop + ((topLanes.get(key) ?? 0) + 0.5) * CANVAS.laneGap;
    if (route.kind === 'skip') return nodesBottom + ((bottomLanes.get(key) ?? 0) + 0.5) * CANVAS.laneGap;
    return undefined;
  };
  const ends = new Map<string, Array<{ route: Route; end: 'start' | 'end'; towards: number }>>();
  for (const route of routes) {
    const other = (node: CanvasNode): number => laneY(route) ?? node.y + node.height / 2;
    for (const [end, node, side, otherNode] of [
      ['start', route.from, route.startSide, route.to],
      ['end', route.to, route.endSide, route.from],
    ] as const) {
      const slot = `${node.statusId}|${side}`;
      const list = ends.get(slot) ?? [];
      list.push({ route, end, towards: other(otherNode) });
      ends.set(slot, list);
    }
  }
  const ports = new Map<string, Point>();
  for (const [slot, list] of ends) {
    const [statusId, side] = slot.split('|') as [string, Side];
    const node = nodes.get(statusId) as CanvasNode;
    list.sort((a, b) => a.towards - b.towards || keyOf(a.route.edge).localeCompare(keyOf(b.route.edge)) || a.end.localeCompare(b.end));
    list.forEach((item, index) => ports.set(`${keyOf(item.route.edge)}|${item.end}`, { x: sideX(node, side), y: node.y + (node.height * (index + 1)) / (list.length + 1) }));
  }

  const canvasEdges = routes.map((route): CanvasEdge => {
    const key = keyOf(route.edge);
    const start = ports.get(`${key}|start`) as Point;
    const end = ports.get(`${key}|end`) as Point;
    const base = { key, fromStatusId: route.edge.fromStatusId, toStatusId: route.edge.toStatusId, kind: route.kind, start, end };
    switch (route.kind) {
      case 'adjacent': {
        const dx = (end.x - start.x) / 2;
        const [c1, c2] = [{ x: start.x + dx, y: start.y }, { x: end.x - dx, y: end.y }];
        return { ...base, path: `M ${fmt(start.x)} ${fmt(start.y)} C ${fmt(c1.x)} ${fmt(c1.y)} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(end.x)} ${fmt(end.y)}`, label: bezierMid(start, c1, c2, end) };
      }
      case 'same-column': {
        const distance = Math.abs(route.to.row - route.from.row);
        const bulge = Math.min(24 + 8 * distance, 40) * (route.startSide === 'right' ? 1 : -1);
        const [c1, c2] = [{ x: start.x + bulge, y: start.y }, { x: end.x + bulge, y: end.y }];
        return { ...base, path: `M ${fmt(start.x)} ${fmt(start.y)} C ${fmt(c1.x)} ${fmt(c1.y)} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(end.x)} ${fmt(end.y)}`, label: bezierMid(start, c1, c2, end) };
      }
      case 'back':
      case 'skip': {
        const lanes = route.kind === 'back' ? topLanes : bottomLanes;
        const offset = gutterOffset(lanes.get(key) ?? 0);
        const y = laneY(route) as number;
        const x1 = route.startSide === 'left' ? start.x - offset : start.x + offset;
        const x2 = route.endSide === 'left' ? end.x - offset : end.x + offset;
        const path = `M ${fmt(start.x)} ${fmt(start.y)} H ${fmt(x1)} V ${fmt(y)} H ${fmt(x2)} V ${fmt(end.y)} H ${fmt(end.x)}`;
        return { ...base, path, label: { x: (x1 + x2) / 2, y } };
      }
    }
  });

  return {
    width,
    height,
    columns: CATEGORY_ORDER.map((category, index) => ({ category, x: CANVAS.padding + index * CANVAS.columnWidth + CANVAS.columnWidth / 2, y: CANVAS.padding + CANVAS.header / 2 })),
    nodes: [...nodes.values()].sort(compareNodes),
    edges: canvasEdges,
    unplaced: [...unplaced].sort((a, b) => keyOf(a).localeCompare(keyOf(b))),
  };
}
