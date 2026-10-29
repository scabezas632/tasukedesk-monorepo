import type { Status, StatusCategory } from '@tasuke/sdk';
import { edgeKey } from './workflow-editor';
import type { Edge } from './workflow-editor';

/**
 * The geometry of the workflow canvas (ADR-0088, ADR-0093) as plain data: where each status sits and how each step is drawn. A node sits where an administrator left it (the positions the
 * product keeps, shared by every administrator) or, when nobody placed it yet, where `autoLayout` puts it: left to right by how many steps it is from the initial statuses, ties in catalogue
 * order, the same for the same catalogue and steps. There are no columns by category. A step leaves its origin by the side that faces the target and arrives by the side that faces the
 * origin (left/right when the nodes stand side by side, top/bottom when they are stacked), as a curve that bends away from both nodes, so it never cuts through the two statuses it joins;
 * the ends that meet on one side of a node are spread along it, so the two directions between two statuses never share a line. What cannot be drawn (a step to or from a status that is
 * not on the canvas, or from a status to itself) is listed.
 */
export const CANVAS = {
  padding: 24,
  columnWidth: 220,
  nodeWidth: 156,
  nodeHeight: 48,
  rowPitch: 88,
} as const;

export interface CanvasPoint {
  readonly x: number;
  readonly y: number;
}

export interface CanvasNode {
  readonly statusId: string;
  readonly category: StatusCategory;
  readonly archived: boolean;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CanvasEdge {
  readonly key: string;
  readonly fromStatusId: string;
  readonly toStatusId: string;
  readonly start: CanvasPoint;
  readonly end: CanvasPoint;
  /** An SVG path from `start` to `end`: one cubic curve. */
  readonly path: string;
  /** Where the label of the step goes, on its line. */
  readonly label: CanvasPoint;
}

export interface CanvasBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CanvasLayout {
  /** The box that holds every node, with `CANVAS.padding` around it. */
  readonly bounds: CanvasBounds;
  readonly nodes: readonly CanvasNode[];
  readonly edges: readonly CanvasEdge[];
  readonly unplaced: readonly Edge[];
  /** The arrow of a step being created in the side panel (ADR-0094 §4), not yet in the draft: drawn apart, and only while both ends are on the canvas. */
  readonly provisional?: CanvasEdge;
}

/** What the canvas draws besides the draft: the two ends of a step being created (ADR-0094 §4). */
export interface CanvasLayoutOptions {
  readonly provisional?: Pick<Edge, 'fromStatusId' | 'toStatusId'>;
}

type Side = 'left' | 'right' | 'top' | 'bottom';

const fmt = (n: number): string => String(Math.round(n * 100) / 100);
const bezierAt = (p0: CanvasPoint, p1: CanvasPoint, p2: CanvasPoint, p3: CanvasPoint): CanvasPoint => ({ x: (p0.x + 3 * p1.x + 3 * p2.x + p3.x) / 8, y: (p0.y + 3 * p1.y + 3 * p2.y + p3.y) / 8 });
const keyOf = (edge: Pick<Edge, 'fromStatusId' | 'toStatusId'>): string => edgeKey(edge.fromStatusId, edge.toStatusId);

/** The statuses the canvas draws: every active status, and an archived one only while a step of the draft still leaves it (that step has to go before publishing), in catalogue order. */
export function canvasStatuses(statuses: readonly Status[], edges: readonly Edge[]): Status[] {
  const leaving = new Set(edges.map((edge) => edge.fromStatusId));
  return statuses.filter((status) => !status.archived || leaving.has(status.id));
}

/**
 * Where each of `statuses` (those on the canvas, in catalogue order) sits when nobody placed it: in the column of its distance, in steps, from the initial statuses (the NEW ones; when none
 * is on the canvas, those no step leads to), one row per status of the column in catalogue order. The statuses no step reaches share a column after the rest.
 */
export function autoLayout(statuses: readonly Status[], edges: readonly Edge[]): Map<string, CanvasPoint> {
  const ids = new Set(statuses.map((status) => status.id));
  const next = new Map<string, string[]>();
  for (const edge of edges) {
    if (!ids.has(edge.fromStatusId) || !ids.has(edge.toStatusId) || edge.fromStatusId === edge.toStatusId) continue;
    next.set(edge.fromStatusId, [...(next.get(edge.fromStatusId) ?? []), edge.toStatusId]);
  }
  const targets = new Set([...next.values()].flat());
  let roots = statuses.filter((status) => status.category === 'NEW');
  if (roots.length === 0) roots = statuses.filter((status) => !targets.has(status.id));
  if (roots.length === 0) roots = statuses.slice(0, 1);

  const layer = new Map<string, number>(roots.map((status) => [status.id, 0]));
  let frontier = roots.map((status) => status.id);
  while (frontier.length > 0) {
    const reached: string[] = [];
    for (const id of frontier) {
      for (const target of next.get(id) ?? []) {
        if (layer.has(target)) continue;
        layer.set(target, (layer.get(id) ?? 0) + 1);
        reached.push(target);
      }
    }
    frontier = reached;
  }
  const unreached = Math.max(-1, ...layer.values()) + 1;

  const rows = new Map<number, number>();
  const positions = new Map<string, CanvasPoint>();
  for (const status of statuses) {
    const column = layer.get(status.id) ?? unreached;
    const row = rows.get(column) ?? 0;
    rows.set(column, row + 1);
    positions.set(status.id, { x: CANVAS.padding + column * CANVAS.columnWidth, y: CANVAS.padding + row * CANVAS.rowPitch });
  }
  return positions;
}

const overlap = (a: CanvasPoint, b: CanvasPoint): boolean => Math.abs(a.x - b.x) < CANVAS.nodeWidth && Math.abs(a.y - b.y) < CANVAS.nodeHeight;

/** The side of `from` a step to `to` leaves by: towards the target when they stand side by side, else above or below it. */
function sideTowards(from: CanvasNode, to: CanvasNode): Side {
  if (to.x >= from.x + from.width) return 'right';
  if (to.x + to.width <= from.x) return 'left';
  return to.y + to.height / 2 >= from.y + from.height / 2 ? 'bottom' : 'top';
}
const OPPOSITE: Record<Side, Side> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
const NORMAL: Record<Side, CanvasPoint> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } };
const vertical = (side: Side): boolean => side === 'top' || side === 'bottom';

/** The point `index` of `count` spread along one side of a node. */
function portOn(node: CanvasNode, side: Side, index: number, count: number): CanvasPoint {
  const along = (length: number): number => (length * (index + 1)) / (count + 1);
  switch (side) {
    case 'left':
      return { x: node.x, y: node.y + along(node.height) };
    case 'right':
      return { x: node.x + node.width, y: node.y + along(node.height) };
    case 'top':
      return { x: node.x + along(node.width), y: node.y };
    case 'bottom':
      return { x: node.x + along(node.width), y: node.y + node.height };
  }
}

/**
 * The canvas of the draft: the nodes where they are kept (`stored`) or laid out, and the arrows between them. A stored position of a status not on the canvas is ignored. `moving` puts
 * nodes somewhere for the moment (a node being dragged) after the others are placed, so the nodes laid out automatically stay where they were while it moves. `options.provisional`
 * adds the arrow of a step being created: it takes its place among the ends of its nodes like any arrow, but lays out no node, so nothing moves while the panel is open.
 */
export function canvasLayout(
  statuses: readonly Status[],
  edges: readonly Edge[],
  stored: ReadonlyMap<string, CanvasPoint>,
  moving: ReadonlyMap<string, CanvasPoint> = new Map(),
  options: CanvasLayoutOptions = {},
): CanvasLayout {
  const shown = canvasStatuses(statuses, edges);
  const auto = autoLayout(shown, edges);
  const kept = shown.filter((status) => stored.has(status.id)).map((status) => stored.get(status.id) as CanvasPoint);
  const taken: CanvasPoint[] = [...kept];
  const nodes = new Map<string, CanvasNode>();
  for (const status of shown) {
    let at = stored.get(status.id);
    if (at === undefined) {
      // A node nobody placed goes down its column until it covers no other node.
      at = auto.get(status.id) ?? { x: CANVAS.padding, y: CANVAS.padding };
      while (taken.some((other) => overlap(other, at as CanvasPoint))) at = { x: at.x, y: at.y + CANVAS.rowPitch };
      taken.push(at);
    }
    nodes.set(status.id, { statusId: status.id, category: status.category, archived: status.archived, x: at.x, y: at.y, width: CANVAS.nodeWidth, height: CANVAS.nodeHeight });
  }
  for (const [statusId, at] of moving) {
    const node = nodes.get(statusId);
    if (node !== undefined) nodes.set(statusId, { ...node, x: at.x, y: at.y });
  }

  const unplaced: Edge[] = [];
  const routes: Array<{ edge: Pick<Edge, 'fromStatusId' | 'toStatusId'>; from: CanvasNode; to: CanvasNode; startSide: Side; endSide: Side; provisional: boolean }> = [];
  const route = (edge: Pick<Edge, 'fromStatusId' | 'toStatusId'>, provisional: boolean): boolean => {
    const from = nodes.get(edge.fromStatusId);
    const to = nodes.get(edge.toStatusId);
    if (from === undefined || to === undefined || from === to) return false;
    const startSide = sideTowards(from, to);
    routes.push({ edge, from, to, startSide, endSide: OPPOSITE[startSide], provisional });
    return true;
  };
  for (const edge of [...edges].sort((a, b) => keyOf(a).localeCompare(keyOf(b)))) {
    if (!route(edge, false)) unplaced.push(edge);
  }
  const provisional = options.provisional;
  if (provisional !== undefined && !edges.some((edge) => keyOf(edge) === keyOf(provisional))) route(provisional, true);

  // Ports: the ends on one side of a node are spread along it, ordered by where the other end is, so lines leave and arrive side by side instead of on top of each other.
  const slots = new Map<string, Array<{ key: string; end: 'start' | 'end'; towards: number }>>();
  for (const route of routes) {
    for (const [end, node, side, other] of [
      ['start', route.from, route.startSide, route.to],
      ['end', route.to, route.endSide, route.from],
    ] as const) {
      const slot = `${node.statusId}|${side}`;
      const towards = vertical(side) ? other.x + other.width / 2 : other.y + other.height / 2;
      slots.set(slot, [...(slots.get(slot) ?? []), { key: keyOf(route.edge), end, towards }]);
    }
  }
  const ports = new Map<string, CanvasPoint>();
  for (const [slot, list] of slots) {
    const [statusId, side] = slot.split('|') as [string, Side];
    const node = nodes.get(statusId) as CanvasNode;
    list.sort((a, b) => a.towards - b.towards || a.key.localeCompare(b.key) || a.end.localeCompare(b.end));
    list.forEach((item, index) => ports.set(`${item.key}|${item.end}`, portOn(node, side, index, list.length)));
  }

  const drawn = routes.map(({ edge, startSide, endSide, provisional }): { readonly edge: CanvasEdge; readonly provisional: boolean } => {
    const key = keyOf(edge);
    const start = ports.get(`${key}|start`) as CanvasPoint;
    const end = ports.get(`${key}|end`) as CanvasPoint;
    // The curve leaves and enters along the normal of its sides, far enough to bend round the corner of the node, never so far that it loops.
    const bend = Math.min(120, Math.max(36, Math.hypot(end.x - start.x, end.y - start.y) / 2));
    const c1 = { x: start.x + NORMAL[startSide].x * bend, y: start.y + NORMAL[startSide].y * bend };
    const c2 = { x: end.x + NORMAL[endSide].x * bend, y: end.y + NORMAL[endSide].y * bend };
    const drawnEdge: CanvasEdge = {
      key,
      fromStatusId: edge.fromStatusId,
      toStatusId: edge.toStatusId,
      start,
      end,
      path: `M ${fmt(start.x)} ${fmt(start.y)} C ${fmt(c1.x)} ${fmt(c1.y)} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(end.x)} ${fmt(end.y)}`,
      label: bezierAt(start, c1, c2, end),
    };
    return { edge: drawnEdge, provisional };
  });
  const canvasEdges = drawn.filter((item) => !item.provisional).map((item) => item.edge);
  const drawnProvisional = drawn.find((item) => item.provisional)?.edge;

  const placed = [...nodes.values()];
  const minX = placed.length === 0 ? 0 : Math.min(...placed.map((node) => node.x));
  const minY = placed.length === 0 ? 0 : Math.min(...placed.map((node) => node.y));
  const maxX = placed.length === 0 ? 0 : Math.max(...placed.map((node) => node.x + node.width));
  const maxY = placed.length === 0 ? 0 : Math.max(...placed.map((node) => node.y + node.height));
  return {
    bounds: { x: minX - CANVAS.padding, y: minY - CANVAS.padding, width: maxX - minX + 2 * CANVAS.padding, height: maxY - minY + 2 * CANVAS.padding },
    nodes: placed,
    edges: canvasEdges,
    unplaced: [...unplaced].sort((a, b) => keyOf(a).localeCompare(keyOf(b))),
    ...(drawnProvisional === undefined ? {} : { provisional: drawnProvisional }),
  };
}
