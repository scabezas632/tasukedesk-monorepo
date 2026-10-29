import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { moveWorkflowCanvasNodeRequestSchema, workflowCanvasSchema } from '../index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const STATUS = '00000000-0000-7000-8000-0000000000a1';

describe('workflowCanvasSchema (GET /v1/products/:productId/workflow-canvas, ADR-0093)', () => {
  const canvas = { productId: PRODUCT, nodes: [{ statusId: STATUS, x: 12.5, y: -40 }] };

  it('accepts the stored nodes of the product', () => {
    expect(workflowCanvasSchema.parse(canvas)).toEqual(canvas);
    expect(workflowCanvasSchema.parse({ productId: PRODUCT, nodes: [] })).toEqual({ productId: PRODUCT, nodes: [] });
  });

  it('strips what it does not declare', () => {
    expect(JSON.stringify(workflowCanvasSchema.parse({ ...canvas, tenantId: PRODUCT }))).not.toContain('tenantId');
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(workflowCanvasSchema)?.id).toBe('WorkflowCanvas');
    expect(z.globalRegistry.get(moveWorkflowCanvasNodeRequestSchema)?.id).toBe('MoveWorkflowCanvasNodeRequest');
  });
});

describe('moveWorkflowCanvasNodeRequestSchema (PUT /v1/products/:productId/workflow-canvas/nodes/:statusId, ADR-0093)', () => {
  it('accepts a position; the range is the domain\'s to judge', () => {
    expect(moveWorkflowCanvasNodeRequestSchema.parse({ x: 1e9, y: -3.25 })).toEqual({ x: 1e9, y: -3.25 });
  });

  it.each([
    ['a missing coordinate', { x: 1 }],
    ['a coordinate that is not a number', { x: '1', y: 2 }],
    ['an undeclared key (STRICT)', { x: 1, y: 2, statusId: STATUS }],
  ])('refuses %s', (_, body) => {
    expect(moveWorkflowCanvasNodeRequestSchema.safeParse(body).success).toBe(false);
  });
});
