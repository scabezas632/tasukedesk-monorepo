import { describe, expect, it } from 'vitest';
import type { Status } from '@tasuke/sdk';
import { anchorPoint, autoLayout, CANVAS, CANVAS_ANCHORS, canvasLayout, canvasStatuses, nearestAnchor } from '../workflow-canvas';
import type { CanvasEdge, CanvasLayout, CanvasNode, CanvasPoint } from '../workflow-canvas';
import { edgeOf } from '../workflow-editor';
import type { Edge } from '../workflow-editor';

const status = (id: string, name: string, category: Status['category'], extra: Partial<Status> = {}): Status => ({ id, name, category, archived: false, syncRole: null, ...extra });
const statuses: Status[] = [
  status('new', 'Nuevo', 'NEW'),
  status('prog', 'En progreso', 'OPEN'),
  status('review', 'En revisión', 'OPEN'),
  status('wait', 'Esperando cliente', 'WAITING_CUSTOMER'),
  status('done', 'Resuelto', 'SOLVED'),
  status('closed', 'Cerrado', 'CLOSED'),
  status('old', 'Antiguo', 'OPEN', { archived: true }),
];
const e = (from: string, to: string): Edge => edgeOf({ fromStatusId: from, toStatusId: to });
const flow = [e('new', 'prog'), e('prog', 'review'), e('review', 'prog'), e('prog', 'wait'), e('wait', 'prog'), e('prog', 'done'), e('done', 'closed'), e('done', 'prog')];
const edgeAt = (layout: CanvasLayout, from: string, to: string): CanvasEdge => {
  const found = layout.edges.find((edge) => edge.fromStatusId === from && edge.toStatusId === to);
  if (found === undefined) throw new Error(`no edge ${from}>${to}`);
  return found;
};
const nodeAt = (layout: CanvasLayout, id: string): CanvasNode => {
  const found = layout.nodes.find((node) => node.statusId === id);
  if (found === undefined) throw new Error(`no node ${id}`);
  return found;
};
const overlaps = (a: CanvasNode, b: CanvasNode): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/** Does the segment from `p` to `q` pass through the box of `node`? Sampled: enough for a curve drawn as short segments. */
function crosses(path: string, node: CanvasNode): boolean {
  const numbers = path.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
  const [p0, c1, c2, p3] = [0, 2, 4, 6].map((i) => ({ x: numbers[i] ?? 0, y: numbers[i + 1] ?? 0 })) as [CanvasPoint, CanvasPoint, CanvasPoint, CanvasPoint];
  for (let step = 1; step < 20; step += 1) {
    const t = step / 20;
    const u = 1 - t;
    const x = u ** 3 * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t ** 3 * p3.x;
    const y = u ** 3 * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t ** 3 * p3.y;
    if (x > node.x + 1 && x < node.x + node.width - 1 && y > node.y + 1 && y < node.y + node.height - 1) return true;
  }
  return false;
}

describe('the statuses on the canvas', () => {
  it('is every active status, and an archived one only while a step of the draft still leaves it, in catalogue order', () => {
    expect(canvasStatuses(statuses, []).map((s) => s.id)).toEqual(['new', 'prog', 'review', 'wait', 'done', 'closed']);
    expect(canvasStatuses(statuses, [e('prog', 'old')]).map((s) => s.id)).not.toContain('old');
    expect(canvasStatuses(statuses, [e('old', 'prog')]).map((s) => s.id)).toContain('old');
  });
});

describe('the automatic layout (statuses nobody placed)', () => {
  it('lays the statuses out left to right by how many steps they are from the initial (NEW) statuses, ties by catalogue order', () => {
    const positions = autoLayout(canvasStatuses(statuses, flow), flow);
    const column = (id: string): number => ((positions.get(id)?.x ?? 0) - CANVAS.padding) / CANVAS.columnWidth;
    const row = (id: string): number => ((positions.get(id)?.y ?? 0) - CANVAS.padding) / CANVAS.rowPitch;
    expect(['new', 'prog', 'review', 'wait', 'done', 'closed'].map((id) => [id, column(id), row(id)])).toEqual([
      ['new', 0, 0],
      ['prog', 1, 0],
      ['review', 2, 0],
      ['wait', 2, 1],
      ['done', 2, 2],
      ['closed', 3, 0],
    ]);
  });

  it('puts the statuses no step reaches in a column after the rest', () => {
    const positions = autoLayout(canvasStatuses(statuses, [e('new', 'prog')]), [e('new', 'prog')]);
    expect(positions.get('review')?.x).toBe(CANVAS.padding + 2 * CANVAS.columnWidth);
    expect(positions.get('wait')?.x).toBe(CANVAS.padding + 2 * CANVAS.columnWidth);
    expect(positions.get('wait')?.y).toBe(CANVAS.padding + CANVAS.rowPitch);
  });

  it('starts from the statuses nothing leads to when the product has no NEW status on the canvas', () => {
    const noNew = statuses.filter((s) => s.category !== 'NEW');
    const steps = [e('prog', 'done'), e('done', 'closed')];
    const positions = autoLayout(canvasStatuses(noNew, steps), steps);
    expect(positions.get('prog')?.x).toBe(CANVAS.padding);
    expect(positions.get('closed')?.x).toBe(CANVAS.padding + 2 * CANVAS.columnWidth);
  });

  it('is the same for the same catalogue and steps (deterministic)', () => {
    expect(autoLayout(canvasStatuses(statuses, flow), [...flow].reverse())).toEqual(autoLayout(canvasStatuses(statuses, flow), flow));
  });
});

describe('the nodes of the canvas', () => {
  it('uses the stored position of a status and the automatic one for the rest, all nodes of the same size', () => {
    const layout = canvasLayout(statuses, flow, new Map([['prog', { x: 900, y: -40 }]]));
    expect(nodeAt(layout, 'prog')).toMatchObject({ x: 900, y: -40, width: CANVAS.nodeWidth, height: CANVAS.nodeHeight, category: 'OPEN', archived: false });
    expect(nodeAt(layout, 'new')).toMatchObject({ x: CANVAS.padding, y: CANVAS.padding });
    expect(layout.nodes.map((node) => node.statusId)).toEqual(['new', 'prog', 'review', 'wait', 'done', 'closed']);
  });

  it('ignores a stored position of a status that is not on the canvas', () => {
    const layout = canvasLayout(statuses, flow, new Map([['gone', { x: 1, y: 1 }], ['old', { x: 5, y: 5 }]]));
    expect(layout.nodes.map((node) => node.statusId)).not.toContain('gone');
    expect(layout.nodes.map((node) => node.statusId)).not.toContain('old');
  });

  it('moves an automatically placed node down until it overlaps no stored node', () => {
    const layout = canvasLayout(statuses, flow, new Map([['closed', { x: CANVAS.padding, y: CANVAS.padding }]]));
    const [placed, auto] = [nodeAt(layout, 'closed'), nodeAt(layout, 'new')];
    expect(overlaps(placed, auto)).toBe(false);
    expect(auto.x).toBe(CANVAS.padding);
  });

  it('draws a node being dragged where the pointer has it, and leaves every other node where it was', () => {
    const still = canvasLayout(statuses, flow, new Map());
    const dragging = canvasLayout(statuses, flow, new Map(), new Map([['wait', { x: CANVAS.padding, y: CANVAS.padding }]]));
    expect(nodeAt(dragging, 'wait')).toMatchObject({ x: CANVAS.padding, y: CANVAS.padding });
    for (const node of still.nodes.filter((n) => n.statusId !== 'wait')) expect(nodeAt(dragging, node.statusId), node.statusId).toEqual(node);
  });

  it('tells the box that holds every node, with some room around it', () => {
    const layout = canvasLayout(statuses, flow, new Map([['prog', { x: -200, y: 600 }]]));
    expect(layout.bounds.x).toBe(-200 - CANVAS.padding);
    expect(layout.bounds.y + layout.bounds.height).toBe(600 + CANVAS.nodeHeight + CANVAS.padding);
  });
});

describe('the arrows of the canvas', () => {
  it('draws one arrow per step between two nodes, from the side of the origin that faces the target', () => {
    const layout = canvasLayout(statuses, flow, new Map());
    const forward = edgeAt(layout, 'new', 'prog');
    const [from, to] = [nodeAt(layout, 'new'), nodeAt(layout, 'prog')];
    expect(forward.start.x).toBe(from.x + from.width);
    expect(forward.end.x).toBe(to.x);
    expect(forward.path.startsWith('M ')).toBe(true);
    expect(layout.edges).toHaveLength(flow.length);
  });

  it('leaves from the bottom and arrives at the top when the nodes are stacked', () => {
    const layout = canvasLayout(statuses, [e('new', 'prog')], new Map([['new', { x: 0, y: 0 }], ['prog', { x: 10, y: 300 }]]));
    const edge = edgeAt(layout, 'new', 'prog');
    expect(edge.start.y).toBe(CANVAS.nodeHeight);
    expect(edge.end.y).toBe(300);
  });

  it('keeps the two directions between two statuses on separate lines', () => {
    const layout = canvasLayout(statuses, flow, new Map());
    const [there, back] = [edgeAt(layout, 'prog', 'review'), edgeAt(layout, 'review', 'prog')];
    expect(there.start).not.toEqual(back.end);
    expect(there.end).not.toEqual(back.start);
  });

  it('does not cut through the nodes it joins', () => {
    const layout = canvasLayout(statuses, flow, new Map([['done', { x: 100, y: 400 }]]));
    for (const edge of layout.edges) {
      expect(crosses(edge.path, nodeAt(layout, edge.fromStatusId)), edge.key).toBe(false);
      expect(crosses(edge.path, nodeAt(layout, edge.toStatusId)), edge.key).toBe(false);
    }
  });

  it('lists the steps it cannot draw: to or from a status not on the canvas, or from a status to itself', () => {
    const layout = canvasLayout(statuses, [e('new', 'prog'), e('prog', 'old'), e('prog', 'prog'), e('ghost', 'new')], new Map());
    expect(layout.edges.map((edge) => edge.key)).toEqual(['new>prog']);
    expect(layout.unplaced.map((edge) => `${edge.fromStatusId}>${edge.toStatusId}`)).toEqual(['ghost>new', 'prog>old', 'prog>prog']);
  });
});

describe('the provisional arrow of a step being created (ADR-0094 §4)', () => {
  it('draws the arrow between the chosen origin and target apart from the steps, moving no node', () => {
    const without = canvasLayout(statuses, flow, new Map());
    const layout = canvasLayout(statuses, flow, new Map(), new Map(), { provisional: { fromStatusId: 'new', toStatusId: 'closed' } });
    expect(layout.nodes).toEqual(without.nodes);
    expect(layout.edges.map((edge) => edge.key)).toEqual(without.edges.map((edge) => edge.key));
    expect(layout.provisional?.key).toBe('new>closed');
    expect(layout.provisional?.path.startsWith('M ')).toBe(true);
  });

  it('leaves every existing arrow exactly where it was, its ends included, while the provisional one is shown', () => {
    // prog already has several automatic ends on its sides; a new step from prog to closed must not re-spread them.
    const without = canvasLayout(statuses, flow, new Map());
    for (const [from, to] of [['prog', 'closed'], ['new', 'closed'], ['review', 'wait']] as const) {
      const layout = canvasLayout(statuses, flow, new Map(), new Map(), { provisional: { fromStatusId: from, toStatusId: to } });
      expect(layout.provisional?.key).toBe(`${from}>${to}`);
      expect(layout.edges).toEqual(without.edges);
    }
  });

  it('draws none while an end is missing, for a step that already exists, or from a status to itself', () => {
    expect(canvasLayout(statuses, flow, new Map()).provisional).toBeUndefined();
    expect(canvasLayout(statuses, flow, new Map(), new Map(), { provisional: { fromStatusId: 'new', toStatusId: '' } }).provisional).toBeUndefined();
    expect(canvasLayout(statuses, flow, new Map(), new Map(), { provisional: { fromStatusId: 'new', toStatusId: 'prog' } }).provisional).toBeUndefined();
    expect(canvasLayout(statuses, flow, new Map(), new Map(), { provisional: { fromStatusId: 'new', toStatusId: 'new' } }).provisional).toBeUndefined();
  });
});

describe('the anchors of a status and the style of an arrow (ADR-0094)', () => {
  const box: CanvasNode = { statusId: 'n', category: 'OPEN', archived: false, x: 100, y: 200, width: 160, height: 40 };
  const pair = new Map([['new', { x: 0, y: 0 }], ['prog', { x: 400, y: 0 }]]);
  const styled = (style: { shape?: 'curved' | 'straight'; fromAnchor?: (typeof CANVAS_ANCHORS)[number] | null; toAnchor?: (typeof CANVAS_ANCHORS)[number] | null }) =>
    new Map([['new>prog', { shape: 'curved' as const, fromAnchor: null, toAnchor: null, ...style }]]);

  it('has twelve anchors, three per side at a quarter, the middle and three quarters of it (start is the left or top end)', () => {
    expect(CANVAS_ANCHORS).toHaveLength(12);
    expect(anchorPoint(box, 'top-start')).toEqual({ x: 140, y: 200 });
    expect(anchorPoint(box, 'top-center')).toEqual({ x: 180, y: 200 });
    expect(anchorPoint(box, 'bottom-end')).toEqual({ x: 220, y: 240 });
    expect(anchorPoint(box, 'left-start')).toEqual({ x: 100, y: 210 });
    expect(anchorPoint(box, 'right-center')).toEqual({ x: 260, y: 220 });
    expect(anchorPoint(box, 'right-end')).toEqual({ x: 260, y: 230 });
  });

  it('finds the anchor nearest a point, only within reach', () => {
    expect(nearestAnchor(box, { x: 138, y: 196 })).toBe('top-start');
    expect(nearestAnchor(box, { x: 262, y: 229 })).toBe('right-end');
    expect(nearestAnchor(box, { x: 600, y: 600 })).toBeUndefined();
  });

  it('draws an unstyled arrow curved with both ends automatic, as before', () => {
    const plain = edgeAt(canvasLayout(statuses, [e('new', 'prog')], pair), 'new', 'prog');
    expect(edgeAt(canvasLayout(statuses, [e('new', 'prog')], pair, new Map(), { styles: new Map() }), 'new', 'prog')).toEqual(plain);
    expect(plain.shape).toBe('curved');
    expect(plain.path).toContain(' C ');
  });

  it('starts and ends a pinned end on its anchor, whatever side faces the other status', () => {
    const layout = canvasLayout(statuses, [e('new', 'prog')], pair, new Map(), { styles: styled({ fromAnchor: 'bottom-start', toAnchor: 'top-end' }) });
    const edge = edgeAt(layout, 'new', 'prog');
    expect(edge.start).toEqual(anchorPoint(nodeAt(layout, 'new'), 'bottom-start'));
    expect(edge.end).toEqual(anchorPoint(nodeAt(layout, 'prog'), 'top-end'));
    // The curve leaves along the normal of the pinned side: downwards from the bottom, from above into the top.
    const numbers = edge.path.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
    expect(numbers[3]).toBeGreaterThan(edge.start.y);
    expect(numbers[5]).toBeLessThan(edge.end.y);
  });

  it('keeps an automatic end on the side facing the other status when only the other end is pinned', () => {
    const layout = canvasLayout(statuses, [e('new', 'prog')], pair, new Map(), { styles: styled({ fromAnchor: 'top-center' }) });
    const edge = edgeAt(layout, 'new', 'prog');
    expect(edge.start).toEqual(anchorPoint(nodeAt(layout, 'new'), 'top-center'));
    expect(edge.end.x).toBe(nodeAt(layout, 'prog').x);
  });

  it('spreads only the automatic ends along a side: a pinned end takes no share of it', () => {
    const both = [e('new', 'prog'), e('prog', 'new')];
    const free = canvasLayout(statuses, both, pair);
    const pinned = canvasLayout(statuses, both, pair, new Map(), { styles: new Map([['prog>new', { shape: 'curved' as const, fromAnchor: 'bottom-center' as const, toAnchor: 'bottom-center' as const }]]) });
    expect(edgeAt(free, 'new', 'prog').start.y).not.toBe(CANVAS.nodeHeight / 2);
    expect(edgeAt(pinned, 'new', 'prog').start.y).toBe(CANVAS.nodeHeight / 2);
  });


  it('ignores the style of a pair the draft does not hold', () => {
    const layout = canvasLayout(statuses, [e('new', 'prog')], pair, new Map(), { styles: new Map([['prog>new', { shape: 'straight' as const, fromAnchor: null, toAnchor: null }]]) });
    expect(layout.edges.map((edge) => [edge.key, edge.shape])).toEqual([['new>prog', 'curved']]);
  });
});

describe('a straight arrow: an orthogonal connector with right-angle bends (ADR-0094 §2, 2026-10-29)', () => {
  type Anchor = (typeof CANVAS_ANCHORS)[number];
  const STUB_MIN = 8;
  /** Every status placed: `at` where given, the rest far below, out of the way. */
  const placed = (at: Record<string, CanvasPoint>): Map<string, CanvasPoint> =>
    new Map(statuses.map((s, index) => [s.id, at[s.id] ?? { x: index * 400, y: 4000 }]));
  const straight = (fromAnchor: Anchor | null, toAnchor: Anchor | null) => new Map([['new>prog', { shape: 'straight' as const, fromAnchor, toAnchor }]]);
  const draw = (at: Record<string, CanvasPoint>, fromAnchor: Anchor | null = null, toAnchor: Anchor | null = null) => {
    const layout = canvasLayout(statuses, [e('new', 'prog')], placed(at), new Map(), { styles: straight(fromAnchor, toAnchor) });
    return { layout, edge: edgeAt(layout, 'new', 'prog'), from: nodeAt(layout, 'new'), to: nodeAt(layout, 'prog') };
  };
  /** The corners of an `M x y L x y …` path. */
  const pointsOf = (path: string): CanvasPoint[] => {
    expect(path).toMatch(/^M [\d.-]+ [\d.-]+( L [\d.-]+ [\d.-]+)+$/);
    const numbers = path.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
    return Array.from({ length: numbers.length / 2 }, (_, i) => ({ x: numbers[2 * i] ?? 0, y: numbers[2 * i + 1] ?? 0 }));
  };
  const inside = (p: CanvasPoint, q: CanvasPoint, node: CanvasNode): boolean => {
    // Does the axis-aligned segment pq cross the inside of the box (its border excluded)?
    const [x0, x1, y0, y1] = [Math.min(p.x, q.x), Math.max(p.x, q.x), Math.min(p.y, q.y), Math.max(p.y, q.y)];
    return x1 > node.x + 0.5 && x0 < node.x + node.width - 0.5 && y1 > node.y + 0.5 && y0 < node.y + node.height - 0.5;
  };
  const DIRECTION: Record<string, CanvasPoint> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };
  const directionOf = (p: CanvasPoint, q: CanvasPoint): CanvasPoint => ({ x: Math.sign(q.x - p.x), y: Math.sign(q.y - p.y) });
  /** What every orthogonal arrow keeps: axis-aligned segments, out of its own two boxes, leaving and entering perpendicular to the sides. */
  function expectOrthogonal(drawn: ReturnType<typeof draw>, startSide: string, endSide: string): CanvasPoint[] {
    const points = pointsOf(drawn.edge.path);
    expect(points[0]).toEqual(drawn.edge.start);
    expect(points.at(-1)).toEqual(drawn.edge.end);
    for (let i = 1; i < points.length; i += 1) {
      const [p, q] = [points[i - 1] as CanvasPoint, points[i] as CanvasPoint];
      expect(p.x === q.x || p.y === q.y, `segment ${String(i)} is axis-aligned`).toBe(true);
      expect(inside(p, q, drawn.from), `segment ${String(i)} stays out of the origin`).toBe(false);
      expect(inside(p, q, drawn.to), `segment ${String(i)} stays out of the target`).toBe(false);
    }
    expect(directionOf(points[0] as CanvasPoint, points[1] as CanvasPoint)).toEqual(DIRECTION[startSide]);
    // The last segment goes into the target: opposite to the outward normal of its side, so the arrowhead points at the box.
    const into = DIRECTION[endSide] as CanvasPoint;
    expect(directionOf(points.at(-2) as CanvasPoint, points.at(-1) as CanvasPoint)).toEqual({ x: 0 - into.x || 0, y: 0 - into.y || 0 });
    return points;
  }
  const bends = (points: readonly CanvasPoint[]): number => points.length - 2;

  it('is one horizontal segment when the two ends face each other on one line', () => {
    const drawn = draw({ new: { x: 0, y: 0 }, prog: { x: 400, y: 0 } });
    expect(drawn.edge.shape).toBe('straight');
    expect(bends(expectOrthogonal(drawn, 'right', 'left'))).toBe(0);
  });

  it('is one vertical segment for stacked statuses whose ends face each other', () => {
    const drawn = draw({ new: { x: 0, y: 0 }, prog: { x: 0, y: 300 } }, 'bottom-center', 'top-center');
    expect(bends(expectOrthogonal(drawn, 'bottom', 'top'))).toBe(0);
  });

  it('bends once (an L) between perpendicular sides', () => {
    const drawn = draw({ new: { x: 0, y: 0 }, prog: { x: 400, y: 300 } }, 'right-center', 'top-center');
    expect(bends(expectOrthogonal(drawn, 'right', 'top'))).toBe(1);
  });

  it('bends twice (a Z) between facing sides that are not on one line', () => {
    const drawn = draw({ new: { x: 0, y: 0 }, prog: { x: 400, y: 200 } });
    expect(bends(expectOrthogonal(drawn, 'right', 'left'))).toBe(2);
  });

  it('goes round in a U, leaving and entering by a stub, when both ends are on the same side', () => {
    const drawn = draw({ new: { x: 0, y: 0 }, prog: { x: 400, y: 0 } }, 'top-center', 'top-center');
    const points = expectOrthogonal(drawn, 'top', 'top');
    expect(bends(points)).toBe(2);
    expect((points[0] as CanvasPoint).y - (points[1] as CanvasPoint).y).toBeGreaterThanOrEqual(STUB_MIN);
    expect((points.at(-1) as CanvasPoint).y - (points.at(-2) as CanvasPoint).y).toBeGreaterThanOrEqual(STUB_MIN);
  });

  it('finds its way out of the back of a node and round the other one when the ends face away', () => {
    const drawn = draw({ new: { x: 0, y: 0 }, prog: { x: 400, y: 0 } }, 'left-center', 'right-center');
    expectOrthogonal(drawn, 'left', 'right');
  });

  it('goes round a third status that stands in its way when a simple detour exists', () => {
    const drawn = draw({ new: { x: 0, y: 0 }, prog: { x: 600, y: 0 }, review: { x: 260, y: 10 } });
    const points = expectOrthogonal(drawn, 'right', 'left');
    const review = nodeAt(drawn.layout, 'review');
    for (let i = 1; i < points.length; i += 1) expect(inside(points[i - 1] as CanvasPoint, points[i] as CanvasPoint, review)).toBe(false);
  });

  it('puts its label in the middle of its longest segment', () => {
    const drawn = draw({ new: { x: 0, y: 0 }, prog: { x: 400, y: 300 } }, 'right-center', 'top-center');
    const [a, corner, b] = pointsOf(drawn.edge.path) as [CanvasPoint, CanvasPoint, CanvasPoint];
    const [p, q] = Math.hypot(corner.x - a.x, corner.y - a.y) >= Math.hypot(b.x - corner.x, b.y - corner.y) ? [a, corner] : [corner, b];
    expect(drawn.edge.label).toEqual({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  });
});
