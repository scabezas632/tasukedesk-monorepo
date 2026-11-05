import type { Status, StatusCategory, WorkflowCanvasAnchor, WorkflowCanvasEdgeShape } from '@tasuke/sdk';
import { edgeKey } from './workflow-editor';
import type { Edge } from './workflow-editor';

/**
 * The geometry of the workflow canvas (ADR-0088, ADR-0093) as plain data: where each status sits and how each step is drawn. A node sits where an administrator left it (the positions the
 * product keeps, shared by every administrator) or, when nobody placed it yet, where `autoLayout` puts it: left to right by how many steps it is from the initial statuses, ties in catalogue
 * order, the same for the same catalogue and steps. There are no columns by category. A step leaves its origin by the side that faces the target and arrives by the side that faces the
 * origin (left/right when the nodes stand side by side, top/bottom when they are stacked), as a curve that bends away from both nodes, so it never cuts through the two statuses it joins;
 * the ends that meet on one side of a node are spread along it, so the two directions between two statuses never share a line. What cannot be drawn (a step to or from a status that is
 * not on the canvas, or from a status to itself) is listed. ADR-0094: an end of an arrow can be pinned to one of the twelve anchors of its status (three per side), and an arrow can be drawn
 * straight instead of curved, which is an orthogonal connector of horizontal and vertical runs (`orthogonalRoute`); an end left automatic behaves as above.
 */
export const CANVAS = {
  padding: 24,
  // ADR-0099 §6: the room between two columns holds the longest common label; a status with a saved position never reads these.
  columnWidth: 320,
  nodeWidth: 168,
  /** The height of a status whose name takes up to two lines; a longer name grows it (`nodeHeightFor`). */
  nodeHeight: 56,
  rowPitch: 136,
} as const;

/** The name of a status sits between its seal and its +. */
const NAME_WIDTH = CANVAS.nodeWidth - 76;
/** The name is drawn at 14 px in a heavy weight; a pixel more keeps its estimate on the wide side. */
const NAME_SIZE = 15;
const NAME_LINE = 18;
const NODE_PADDING = 10;
const LABEL_SIZE = 12;
const LABEL_HEIGHT = 16;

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

/** One of the twelve anchors of a status (ADR-0094 §1): a side and where along it. */
export type CanvasAnchor = WorkflowCanvasAnchor;
export type CanvasEdgeShape = WorkflowCanvasEdgeShape;
/** How one arrow is drawn (ADR-0094): its shape and, per end, a pinned anchor or `null` for automatic. */
export interface CanvasEdgeStyle {
  readonly shape: CanvasEdgeShape;
  readonly fromAnchor: CanvasAnchor | null;
  readonly toAnchor: CanvasAnchor | null;
}
/** An arrow nobody styled: curved, both ends automatic. */
export const DEFAULT_EDGE_STYLE: CanvasEdgeStyle = { shape: 'curved', fromAnchor: null, toAnchor: null };
export const CANVAS_EDGE_SHAPES: readonly CanvasEdgeShape[] = ['curved', 'straight'];

export interface CanvasEdge {
  readonly key: string;
  readonly fromStatusId: string;
  readonly toStatusId: string;
  readonly start: CanvasPoint;
  readonly end: CanvasPoint;
  /** An SVG path from `start` to `end`: one cubic curve, or horizontal and vertical runs (`M … L …`) when the arrow is straight. */
  readonly path: string;
  readonly shape: CanvasEdgeShape;
  /** The middle of the line, where the label of the step goes when nothing is there. */
  readonly label: CanvasPoint;
  /** Other points of the line to put the label on when its middle is taken, nearest the middle first. */
  readonly along: readonly CanvasPoint[];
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
  /** The style of each arrow by `from>to` (ADR-0094); a pair the draft does not hold is ignored, an arrow without one is drawn with `DEFAULT_EDGE_STYLE`. */
  readonly styles?: ReadonlyMap<string, CanvasEdgeStyle>;
}

type Side = 'left' | 'right' | 'top' | 'bottom';
type Slot = 'start' | 'center' | 'end';
const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];
const SLOTS: readonly Slot[] = ['start', 'center', 'end'];
/** The twelve anchors, side by side clockwise from the top. */
export const CANVAS_ANCHORS: readonly CanvasAnchor[] = SIDES.flatMap((side) => SLOTS.map((slot) => `${side}-${slot}` as CanvasAnchor));
const SLOT_AT: Record<Slot, number> = { start: 0.25, center: 0.5, end: 0.75 };
const sideOf = (anchor: CanvasAnchor): Side => anchor.split('-')[0] as Side;
/** How far (in canvas units) from an anchor a dropped end still lands on it. */
export const ANCHOR_REACH = 28;

const fmt = (n: number): string => String(Math.round(n * 100) / 100);
const bezierAt = (p0: CanvasPoint, p1: CanvasPoint, p2: CanvasPoint, p3: CanvasPoint): CanvasPoint => ({ x: (p0.x + 3 * p1.x + 3 * p2.x + p3.x) / 8, y: (p0.y + 3 * p1.y + 3 * p2.y + p3.y) / 8 });
const keyOf = (edge: Pick<Edge, 'fromStatusId' | 'toStatusId'>): string => edgeKey(edge.fromStatusId, edge.toStatusId);

const cubicAt = (p0: CanvasPoint, p1: CanvasPoint, p2: CanvasPoint, p3: CanvasPoint, t: number): CanvasPoint => {
  const u = 1 - t;
  const blend = (a: number, b: number, c: number, d: number): number => u ** 3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t ** 3 * d;
  return { x: blend(p0.x, p1.x, p2.x, p3.x), y: blend(p0.y, p1.y, p2.y, p3.y) };
};
/** The point a fraction `t` of the way along `points`. */
function polylineAt(points: readonly CanvasPoint[], t: number): CanvasPoint {
  const lengths = points.slice(1).map((point, index) => Math.hypot(point.x - (points[index] as CanvasPoint).x, point.y - (points[index] as CanvasPoint).y));
  let left = lengths.reduce((sum, length) => sum + length, 0) * t;
  for (const [index, length] of lengths.entries()) {
    if (left <= length && length > 0) {
      const [p, q] = [points[index] as CanvasPoint, points[index + 1] as CanvasPoint];
      return { x: p.x + ((q.x - p.x) * left) / length, y: p.y + ((q.y - p.y) * left) / length };
    }
    left -= length;
  }
  return points.at(-1) ?? { x: 0, y: 0 };
}
/** Where along an arrow a label may go, nearest the middle first. */
const LABEL_STOPS: readonly number[] = [0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82];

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

/**
 * How wide a text is drawn, in pixels, without a browser at hand: an estimate on the wide side, by kind of letter. The geometry is plain data, so it cannot measure; a name that runs over its
 * estimate overflows its box, and is never cut.
 */
function textWidth(text: string, size: number): number {
  let em = 0;
  for (const char of text) {
    if (char.codePointAt(0)! >= 0x2e80) em += 1;
    else if (/[MWmw@]/.test(char)) em += 0.95;
    else if (/[A-Z0-9]/.test(char)) em += 0.72;
    else if (/[iljtfr.,:;' ]/.test(char)) em += 0.28;
    else em += 0.52;
  }
  return em * size;
}

/** How many lines a name takes in its column: word by word, a word wider than the column breaking where it must. */
function nameLines(name: string): number {
  let lines = 1;
  let used = 0;
  const space = textWidth(' ', NAME_SIZE);
  for (const word of name.trim().split(/\s+/)) {
    const width = textWidth(word, NAME_SIZE);
    if (used > 0 && used + space + width <= NAME_WIDTH) {
      used += space + width;
      continue;
    }
    if (used > 0) lines += 1;
    lines += Math.floor(width / NAME_WIDTH);
    used = width % NAME_WIDTH;
  }
  return lines;
}

/** ADR-0099 §3: a name is never cut, so a status is as tall as its name asks, and never shorter than the others. */
export const nodeHeightFor = (name: string): number => Math.max(CANVAS.nodeHeight, nameLines(name) * NAME_LINE + 2 * NODE_PADDING);

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
const touching = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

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

/** How far a straight arrow runs out of its side, and into the target's, before it may bend. */
const STUB = 20;

interface RouteEnd {
  readonly point: CanvasPoint;
  readonly side: Side;
  readonly node: CanvasNode;
}

/** Does the axis-aligned segment from `p` to `q` cross the inside of `node` (its border excluded)? */
function crosses(p: CanvasPoint, q: CanvasPoint, node: CanvasNode): boolean {
  const [x0, x1, y0, y1] = [Math.min(p.x, q.x), Math.max(p.x, q.x), Math.min(p.y, q.y), Math.max(p.y, q.y)];
  return x1 > node.x + 0.5 && x0 < node.x + node.width - 0.5 && y1 > node.y + 0.5 && y0 < node.y + node.height - 0.5;
}

/** `points` without repeated corners nor corners in the middle of a straight run. */
function simplify(points: readonly CanvasPoint[]): CanvasPoint[] {
  const out: CanvasPoint[] = [];
  for (const point of points) {
    const last = out.at(-1);
    if (last !== undefined && last.x === point.x && last.y === point.y) continue;
    const before = out.at(-2);
    if (before !== undefined && last !== undefined && ((before.x === last.x && last.x === point.x) || (before.y === last.y && last.y === point.y))) out.pop();
    out.push(point);
  }
  return out;
}

/** Does the path turn straight back on itself somewhere (a run followed by one in the opposite direction)? */
function doublesBack(points: readonly CanvasPoint[]): boolean {
  for (let i = 2; i < points.length; i += 1) {
    const [a, b, c] = [points[i - 2] as CanvasPoint, points[i - 1] as CanvasPoint, points[i] as CanvasPoint];
    if (Math.sign(b.x - a.x) * Math.sign(c.x - b.x) < 0 || Math.sign(b.y - a.y) * Math.sign(c.y - b.y) < 0) return true;
  }
  return false;
}

/**
 * ADR-0094 §2 (2026-10-29): the corners of a straight arrow, an orthogonal connector. It leaves its origin perpendicular to the side of its end by a short stub, enters the target
 * perpendicular to its side, and joins the two with horizontal and vertical runs only: one run when the ends face each other on one line, else an L (one bend), a Z through the middle or a U
 * round an outer lane. Of those, it keeps one that never crosses its own two boxes, preferring the fewest other statuses crossed, then the fewest bends, then the shortest. Not a router: a
 * status in the way is avoided only when one of these few shapes goes round it.
 */
export function orthogonalRoute(from: RouteEnd, to: RouteEnd, others: readonly CanvasNode[] = []): CanvasPoint[] {
  const out = (end: RouteEnd): CanvasPoint => ({ x: end.point.x + NORMAL[end.side].x * STUB, y: end.point.y + NORMAL[end.side].y * STUB });
  const [a, b] = [out(from), out(to)];
  const boxes = [from.node, to.node];
  const lanes = {
    left: Math.min(...boxes.map((node) => node.x)) - STUB,
    right: Math.max(...boxes.map((node) => node.x + node.width)) + STUB,
    top: Math.min(...boxes.map((node) => node.y)) - STUB,
    bottom: Math.max(...boxes.map((node) => node.y + node.height)) + STUB,
  };
  const [midX, midY] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
  const middles: CanvasPoint[][] = [
    [],
    [{ x: b.x, y: a.y }],
    [{ x: a.x, y: b.y }],
    [{ x: midX, y: a.y }, { x: midX, y: b.y }],
    [{ x: a.x, y: midY }, { x: b.x, y: midY }],
    ...[lanes.left, lanes.right].map((x) => [{ x, y: a.y }, { x, y: b.y }]),
    ...[lanes.top, lanes.bottom].map((y) => [{ x: a.x, y }, { x: b.x, y }]),
  ];
  const candidates = [
    simplify([from.point, to.point]),
    ...middles.map((middle) => simplify([from.point, a, ...middle, b, to.point])),
  ];
  let best: { points: CanvasPoint[]; score: [number, number, number] } | undefined;
  for (const points of candidates) {
    const segments = points.slice(1).map((point, index) => [points[index] as CanvasPoint, point] as const);
    if (segments.some(([p, q]) => p.x !== q.x && p.y !== q.y)) continue; // a diagonal: only the direct run can be one
    if (doublesBack(points) || segments.some(([p, q]) => boxes.some((node) => crosses(p, q, node)))) continue;
    // The first run leaves outwards and the last one enters inwards.
    const [first, last] = [segments[0], segments.at(-1)];
    if (first === undefined || last === undefined) continue;
    if (Math.sign(first[1].x - first[0].x) !== NORMAL[from.side].x || Math.sign(first[1].y - first[0].y) !== NORMAL[from.side].y) continue;
    if (Math.sign(last[1].x - last[0].x) !== -NORMAL[to.side].x || Math.sign(last[1].y - last[0].y) !== -NORMAL[to.side].y) continue;
    const crossed = others.filter((node) => segments.some(([p, q]) => crosses(p, q, node))).length;
    const length = segments.reduce((sum, [p, q]) => sum + Math.abs(q.x - p.x) + Math.abs(q.y - p.y), 0);
    const score: [number, number, number] = [crossed, points.length - 2, length];
    if (best === undefined || score[0] < best.score[0] || (score[0] === best.score[0] && (score[1] < best.score[1] || (score[1] === best.score[1] && score[2] < best.score[2])))) {
      best = { points, score };
    }
  }
  // Two boxes that overlap may leave no clean shape: the stubs joined by an L still show where the arrow goes.
  return best?.points ?? simplify([from.point, a, { x: b.x, y: a.y }, b, to.point]);
}

/** The middle of the longest run of `points`. */
function longestSegmentMiddle(points: readonly CanvasPoint[]): CanvasPoint {
  let best = { length: -1, middle: points[0] ?? { x: 0, y: 0 } };
  for (let i = 1; i < points.length; i += 1) {
    const [p, q] = [points[i - 1] as CanvasPoint, points[i] as CanvasPoint];
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    if (length > best.length) best = { length, middle: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } };
  }
  return best.middle;
}

/** Where `anchor` sits on `node`: a quarter, half or three quarters along its side, counted from the left end of a top or bottom side and from the top end of a left or right one. */
export function anchorPoint(node: CanvasNode, anchor: CanvasAnchor): CanvasPoint {
  const [side, slot] = anchor.split('-') as [Side, Slot];
  const along = SLOT_AT[slot];
  switch (side) {
    case 'top':
      return { x: node.x + node.width * along, y: node.y };
    case 'bottom':
      return { x: node.x + node.width * along, y: node.y + node.height };
    case 'left':
      return { x: node.x, y: node.y + node.height * along };
    case 'right':
      return { x: node.x + node.width, y: node.y + node.height * along };
  }
}

/** The anchor of `node` nearest `point`, when one is within `reach`. */
export function nearestAnchor(node: CanvasNode, point: CanvasPoint, reach = ANCHOR_REACH): CanvasAnchor | undefined {
  let best: { anchor: CanvasAnchor; distance: number } | undefined;
  for (const anchor of CANVAS_ANCHORS) {
    const at = anchorPoint(node, anchor);
    const distance = Math.hypot(at.x - point.x, at.y - point.y);
    if (distance <= reach && (best === undefined || distance < best.distance)) best = { anchor, distance };
  }
  return best?.anchor;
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
  const heightOf = (status: Status): number => nodeHeightFor(status.name);
  const boxAt = (at: CanvasPoint, status: Status): Box => ({ x: at.x, y: at.y, width: CANVAS.nodeWidth, height: heightOf(status) });
  const taken: Box[] = shown.flatMap((status) => {
    const at = stored.get(status.id);
    return at === undefined ? [] : [boxAt(at, status)];
  });
  const nodes = new Map<string, CanvasNode>();
  for (const status of shown) {
    let at = stored.get(status.id);
    if (at === undefined) {
      // A node nobody placed goes down its column until it covers no other node.
      at = auto.get(status.id) ?? { x: CANVAS.padding, y: CANVAS.padding };
      while (taken.some((other) => touching(other, boxAt(at as CanvasPoint, status)))) at = { x: at.x, y: at.y + CANVAS.rowPitch };
      taken.push(boxAt(at, status));
    }
    nodes.set(status.id, { statusId: status.id, category: status.category, archived: status.archived, x: at.x, y: at.y, width: CANVAS.nodeWidth, height: heightOf(status) });
  }
  for (const [statusId, at] of moving) {
    const node = nodes.get(statusId);
    if (node !== undefined) nodes.set(statusId, { ...node, x: at.x, y: at.y });
  }

  const unplaced: Edge[] = [];
  interface Route {
    readonly edge: Pick<Edge, 'fromStatusId' | 'toStatusId'>;
    readonly from: CanvasNode;
    readonly to: CanvasNode;
    readonly startSide: Side;
    readonly endSide: Side;
    readonly style: CanvasEdgeStyle;
    readonly provisional: boolean;
  }
  const routes: Route[] = [];
  const route = (edge: Pick<Edge, 'fromStatusId' | 'toStatusId'>, provisional: boolean): boolean => {
    const from = nodes.get(edge.fromStatusId);
    const to = nodes.get(edge.toStatusId);
    if (from === undefined || to === undefined || from === to) return false;
    const style = (provisional ? undefined : options.styles?.get(keyOf(edge))) ?? DEFAULT_EDGE_STYLE;
    // A pinned end leaves (or arrives) by the side of its anchor; an automatic one by the side facing the other status.
    const facing = sideTowards(from, to);
    const startSide = style.fromAnchor === null ? facing : sideOf(style.fromAnchor);
    const endSide = style.toAnchor === null ? OPPOSITE[facing] : sideOf(style.toAnchor);
    routes.push({ edge, from, to, startSide, endSide, style, provisional });
    return true;
  };
  for (const edge of [...edges].sort((a, b) => keyOf(a).localeCompare(keyOf(b)))) {
    if (!route(edge, false)) unplaced.push(edge);
  }
  const provisional = options.provisional;
  if (provisional !== undefined && !edges.some((edge) => keyOf(edge) === keyOf(provisional))) route(provisional, true);

  // Ports: the automatic ends on one side of a node are spread along it, ordered by where the other end is, so lines leave and arrive side by side instead of on top of each other. A pinned
  // end sits on its anchor and takes no share of the side. The provisional arrow takes no share either: its automatic ends sit in the middle of their side, so the arrows already drawn stay
  // exactly where they were while the panel is open.
  const ports = new Map<string, CanvasPoint>();
  const slots = new Map<string, Array<{ key: string; end: 'start' | 'end'; towards: number }>>();
  for (const route of routes) {
    for (const [end, node, side, other, anchor] of [
      ['start', route.from, route.startSide, route.to, route.style.fromAnchor],
      ['end', route.to, route.endSide, route.from, route.style.toAnchor],
    ] as const) {
      if (anchor !== null) {
        ports.set(`${keyOf(route.edge)}|${end}`, anchorPoint(node, anchor));
        continue;
      }
      if (route.provisional) {
        ports.set(`${keyOf(route.edge)}|${end}`, portOn(node, side, 0, 1));
        continue;
      }
      const slot = `${node.statusId}|${side}`;
      const towards = vertical(side) ? other.x + other.width / 2 : other.y + other.height / 2;
      slots.set(slot, [...(slots.get(slot) ?? []), { key: keyOf(route.edge), end, towards }]);
    }
  }
  for (const [slot, list] of slots) {
    const [statusId, side] = slot.split('|') as [string, Side];
    const node = nodes.get(statusId) as CanvasNode;
    list.sort((a, b) => a.towards - b.towards || a.key.localeCompare(b.key) || a.end.localeCompare(b.end));
    list.forEach((item, index) => ports.set(`${item.key}|${item.end}`, portOn(node, side, index, list.length)));
  }

  const drawn = routes.map(({ edge, from, to, startSide, endSide, style, provisional }): { readonly edge: CanvasEdge; readonly provisional: boolean } => {
    const key = keyOf(edge);
    const start = ports.get(`${key}|start`) as CanvasPoint;
    const end = ports.get(`${key}|end`) as CanvasPoint;
    if (style.shape === 'straight') {
      // An orthogonal connector: the arrowhead follows its last segment, into the target; the label sits in the middle of its longest segment.
      const points = orthogonalRoute({ point: start, side: startSide, node: from }, { point: end, side: endSide, node: to }, [...nodes.values()].filter((node) => node !== from && node !== to));
      const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${fmt(point.x)} ${fmt(point.y)}`).join(' ');
      const label = longestSegmentMiddle(points);
      return { edge: { key, fromStatusId: edge.fromStatusId, toStatusId: edge.toStatusId, start, end, path, shape: 'straight', label, along: LABEL_STOPS.map((stop) => polylineAt(points, stop)) }, provisional };
    }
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
      shape: 'curved',
      label: bezierAt(start, c1, c2, end),
      along: LABEL_STOPS.map((stop) => cubicAt(start, c1, c2, end, stop)),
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

/** How far (in canvas units) a label may be searched away from its arrow, in rings, when no point of the arrow is free. Further than any box a label could be next to. */
const LABEL_RING = 16;
const LABEL_RINGS = 60;
const LABEL_DIRECTIONS: readonly CanvasPoint[] = [{ x: 0, y: -1 }, { x: 0, y: 1 }, { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 1, y: -1 }, { x: -1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }];

/**
 * ADR-0099 §2: where the label of each arrow with a text goes, as the middle of its text on the baseline. On the middle of its line when nothing is there, else the first free point along it,
 * else the nearest free place around its middle: a label never falls on a status nor on another label, even between two statuses a product saved close together. An arrow with no text has none.
 */
export function placeLabels(layout: CanvasLayout, texts: ReadonlyMap<string, string>): Map<string, CanvasPoint> {
  const placed = new Map<string, CanvasPoint>();
  const taken: Box[] = layout.nodes.map((node) => ({ x: node.x - 4, y: node.y - 4, width: node.width + 8, height: node.height + 8 }));
  for (const edge of layout.edges) {
    const text = texts.get(edge.key);
    if (text === undefined || text === '') continue;
    const width = textWidth(text, LABEL_SIZE) + 8;
    const boxOf = (at: CanvasPoint): Box => ({ x: at.x - width / 2, y: at.y - LABEL_HEIGHT + 4, width, height: LABEL_HEIGHT });
    const free = (at: CanvasPoint): boolean => !taken.some((box) => touching(box, boxOf(at)));
    const baseline = (at: CanvasPoint): CanvasPoint => ({ x: at.x, y: at.y - 4 });
    const middle = baseline(edge.label);
    let at = [middle, ...edge.along.map(baseline)].find(free);
    for (let ring = 1; at === undefined && ring <= LABEL_RINGS; ring += 1) {
      at = LABEL_DIRECTIONS.map((direction) => ({ x: middle.x + direction.x * ring * LABEL_RING, y: middle.y + direction.y * ring * LABEL_RING })).find(free);
    }
    const chosen = at ?? middle;
    taken.push(boxOf(chosen));
    placed.set(edge.key, chosen);
  }
  return placed;
}
