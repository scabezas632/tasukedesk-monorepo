import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidWorkflowDataError } from './workflow.errors.js';

/** ADR-0093 §6: how far from the origin a node may sit, on either axis. Far beyond any real map, small enough that a client can always draw it. */
export const CANVAS_COORDINATE_LIMIT = 100_000;

/** Where a node sits on the canvas, in the canvas's own units. */
export interface CanvasPosition {
  readonly x: number;
  readonly y: number;
}

const withinBounds = (value: number): boolean => Number.isFinite(value) && Math.abs(value) <= CANVAS_COORDINATE_LIMIT;

/** A position the canvas accepts: finite coordinates within `CANVAS_COORDINATE_LIMIT`. The error names the field, never the value. */
export function canvasPosition(x: number, y: number): Result<CanvasPosition, InvalidWorkflowDataError> {
  return withinBounds(x) && withinBounds(y) ? Ok({ x, y }) : Err(new InvalidWorkflowDataError('position'));
}

/** ADR-0094 §1: the sides of a status node an arrow may leave or reach, and the three anchors of each side (at its start, centre and end, clockwise). */
export const CANVAS_ANCHOR_SIDES = ['top', 'right', 'bottom', 'left'] as const;
export const CANVAS_ANCHOR_SLOTS = ['start', 'center', 'end'] as const;
export type CanvasAnchorSide = (typeof CANVAS_ANCHOR_SIDES)[number];
export type CanvasAnchorSlot = (typeof CANVAS_ANCHOR_SLOTS)[number];
/** One of the twelve anchor points of a status node: a side and a slot along it. */
export type CanvasAnchor = `${CanvasAnchorSide}-${CanvasAnchorSlot}`;
export const CANVAS_ANCHORS: readonly CanvasAnchor[] = CANVAS_ANCHOR_SIDES.flatMap((side) => CANVAS_ANCHOR_SLOTS.map((slot): CanvasAnchor => `${side}-${slot}`));

/** ADR-0094 §2: how an arrow is drawn; `curved` unless an admin chose otherwise. */
export const CANVAS_EDGE_SHAPES = ['curved', 'straight'] as const;
export type CanvasEdgeShape = (typeof CANVAS_EDGE_SHAPES)[number];

/** How one arrow is drawn: its shape and, per end, a pinned anchor or `null` (automatic: the side facing the other status). */
export interface CanvasEdgeStyle {
  readonly shape: CanvasEdgeShape;
  readonly fromAnchor: CanvasAnchor | null;
  readonly toAnchor: CanvasAnchor | null;
}

/** The style of the arrow between two statuses, keyed by the pair (a draft holds at most one transition per pair). */
export interface CanvasEdge {
  readonly fromStatusId: string;
  readonly toStatusId: string;
  readonly style: CanvasEdgeStyle;
}

const isAnchor = (value: unknown): value is CanvasAnchor => (CANVAS_ANCHORS as readonly unknown[]).includes(value);
const isShape = (value: unknown): value is CanvasEdgeShape => (CANVAS_EDGE_SHAPES as readonly unknown[]).includes(value);
const isAnchorOrAutomatic = (value: unknown): value is CanvasAnchor | null | undefined => value === null || value === undefined || isAnchor(value);

/** A style the canvas accepts: values of the closed lists only; a missing anchor is automatic. The error names the field, never the value. */
export function canvasEdgeStyle(input: { readonly shape: unknown; readonly fromAnchor?: unknown; readonly toAnchor?: unknown }): Result<CanvasEdgeStyle, InvalidWorkflowDataError> {
  const { shape, fromAnchor, toAnchor } = input;
  if (!isShape(shape) || !isAnchorOrAutomatic(fromAnchor) || !isAnchorOrAutomatic(toAnchor)) return Err(new InvalidWorkflowDataError('edgeStyle'));
  return Ok({ shape, fromAnchor: fromAnchor ?? null, toAnchor: toAnchor ?? null });
}

/**
 * ADR-0093 §3: where each status of a product sits on the workflow canvas. A presentation datum of the product, separate from the workflow versions: it changes no
 * behaviour, so nothing that runs tickets, SLA, analytics or automations reads it, it records no event and it has no version (the last write wins). Positions are kept per
 * status id; a position of a status the catalog no longer offers is ignored on read. ADR-0094 §3: it also keeps the style of each arrow by its pair of statuses, ignored on
 * read while one of the two is gone, and back when the pair is.
 */
export class WorkflowCanvasLayout {
  private constructor(
    private readonly positions: ReadonlyMap<string, CanvasPosition>,
    private readonly edges: readonly CanvasEdge[],
  ) {}

  static of(positions: ReadonlyMap<string, CanvasPosition>, edges: readonly CanvasEdge[] = []): WorkflowCanvasLayout {
    return new WorkflowCanvasLayout(new Map(positions), edges.map((edge) => ({ ...edge, style: { ...edge.style } })));
  }

  static empty(): WorkflowCanvasLayout {
    return new WorkflowCanvasLayout(new Map(), []);
  }

  /** The stored position of each of `statusIds` that has one; any other stored position is left out. */
  positionsOf(statusIds: readonly string[]): ReadonlyMap<string, CanvasPosition> {
    const found = new Map<string, CanvasPosition>();
    for (const id of statusIds) {
      const position = this.positions.get(id);
      if (position !== undefined) found.set(id, { x: position.x, y: position.y });
    }
    return found;
  }

  /** The stored style of each arrow whose two statuses are among `statusIds`, ordered by origin then target as `statusIds` lists them; any other stored style is left out. */
  edgesAmong(statusIds: readonly string[]): readonly CanvasEdge[] {
    const order = new Map(statusIds.map((id, index) => [id, index]));
    const rank = (edge: CanvasEdge): [number, number] | undefined => {
      const [from, to] = [order.get(edge.fromStatusId), order.get(edge.toStatusId)];
      return from === undefined || to === undefined ? undefined : [from, to];
    };
    return this.edges
      .flatMap((edge) => {
        const ranked = rank(edge);
        return ranked === undefined ? [] : [{ edge, ranked }];
      })
      .sort((a, b) => a.ranked[0] - b.ranked[0] || a.ranked[1] - b.ranked[1])
      .map(({ edge }) => ({ fromStatusId: edge.fromStatusId, toStatusId: edge.toStatusId, style: { ...edge.style } }));
  }
}
