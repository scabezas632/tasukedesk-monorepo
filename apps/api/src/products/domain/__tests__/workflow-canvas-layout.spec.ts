import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { CANVAS_COORDINATE_LIMIT, canvasPosition, WorkflowCanvasLayout } from '../workflow-canvas-layout.js';
import { InvalidWorkflowDataError } from '../workflow.errors.js';

const [NEW, OPEN, GONE] = ['00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000a2', '00000000-0000-7000-8000-0000000000a3'];

describe('WorkflowCanvasLayout (ADR-0093: where each status sits on the canvas, a presentation datum of the product)', () => {
  describe('canvasPosition', () => {
    it.each([
      [0, 0],
      [-120.5, 48.25],
      [CANVAS_COORDINATE_LIMIT, -CANVAS_COORDINATE_LIMIT],
    ])('accepts finite coordinates within the bound (%d, %d)', (x, y) => {
      expect(expectOk(canvasPosition(x, y))).toEqual({ x, y });
    });

    it.each([
      ['a coordinate past the bound', CANVAS_COORDINATE_LIMIT + 1, 0],
      ['a coordinate before the negative bound', 0, -CANVAS_COORDINATE_LIMIT - 0.5],
      ['an infinite coordinate', Number.POSITIVE_INFINITY, 0],
      ['a coordinate that is not a number', 0, Number.NaN],
    ])('refuses %s, naming the field and never the value', (_, x, y) => {
      const error = expectErr(canvasPosition(x, y), InvalidWorkflowDataError);
      expect(error.field).toBe('position');
      expect(error.message).not.toContain(String(x === 0 ? y : x));
    });
  });

  describe('positionsOf', () => {
    it('answers the stored position of each status asked and leaves out the statuses that no longer exist', () => {
      const layout = WorkflowCanvasLayout.of(new Map([[NEW, { x: 10, y: 20 }], [GONE, { x: 1, y: 1 }]]));
      expect(layout.positionsOf([NEW, OPEN])).toEqual(new Map([[NEW, { x: 10, y: 20 }]]));
    });

    it('is empty for a product nobody arranged yet', () => {
      expect(WorkflowCanvasLayout.empty().positionsOf([NEW, OPEN])).toEqual(new Map());
    });
  });
});
