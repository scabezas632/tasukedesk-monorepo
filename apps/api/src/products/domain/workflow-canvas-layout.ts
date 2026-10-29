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

/**
 * ADR-0093 §3: where each status of a product sits on the workflow canvas. A presentation datum of the product, separate from the workflow versions: it changes no
 * behaviour, so nothing that runs tickets, SLA, analytics or automations reads it, it records no event and it has no version (the last write wins). Positions are kept per
 * status id; a position of a status the catalog no longer offers is ignored on read.
 */
export class WorkflowCanvasLayout {
  private constructor(private readonly positions: ReadonlyMap<string, CanvasPosition>) {}

  static of(positions: ReadonlyMap<string, CanvasPosition>): WorkflowCanvasLayout {
    return new WorkflowCanvasLayout(new Map(positions));
  }

  static empty(): WorkflowCanvasLayout {
    return new WorkflowCanvasLayout(new Map());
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
}
