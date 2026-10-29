import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CANVAS_ANCHOR_VALUES, moveWorkflowCanvasNodeRequestSchema, styleWorkflowCanvasEdgeRequestSchema, workflowCanvasSchema } from '../index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const STATUS = '00000000-0000-7000-8000-0000000000a1';
const OTHER_STATUS = '00000000-0000-7000-8000-0000000000a2';

describe('workflowCanvasSchema (GET /v1/products/:productId/workflow-canvas, ADR-0093)', () => {
  const canvas = {
    productId: PRODUCT,
    nodes: [{ statusId: STATUS, x: 12.5, y: -40 }],
    edges: [{ fromStatusId: STATUS, toStatusId: OTHER_STATUS, shape: 'straight', fromAnchor: 'right-end', toAnchor: null }],
  };

  it('accepts the stored nodes and arrow styles of the product (ADR-0094)', () => {
    expect(workflowCanvasSchema.parse(canvas)).toEqual(canvas);
    expect(workflowCanvasSchema.parse({ productId: PRODUCT, nodes: [], edges: [] })).toEqual({ productId: PRODUCT, nodes: [], edges: [] });
  });

  it('strips what it does not declare', () => {
    expect(JSON.stringify(workflowCanvasSchema.parse({ ...canvas, tenantId: PRODUCT }))).not.toContain('tenantId');
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(workflowCanvasSchema)?.id).toBe('WorkflowCanvas');
    expect(z.globalRegistry.get(moveWorkflowCanvasNodeRequestSchema)?.id).toBe('MoveWorkflowCanvasNodeRequest');
    expect(z.globalRegistry.get(styleWorkflowCanvasEdgeRequestSchema)?.id).toBe('StyleWorkflowCanvasEdgeRequest');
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

describe('styleWorkflowCanvasEdgeRequestSchema (PUT /v1/products/:productId/workflow-canvas/edges/:fromStatusId/:toStatusId, ADR-0094)', () => {
  it('offers twelve anchors, three per side', () => {
    expect(CANVAS_ANCHOR_VALUES).toHaveLength(12);
  });

  it('accepts a shape with pinned, null or missing anchors', () => {
    expect(styleWorkflowCanvasEdgeRequestSchema.parse({ shape: 'straight', fromAnchor: 'top-start', toAnchor: 'left-end' })).toEqual({ shape: 'straight', fromAnchor: 'top-start', toAnchor: 'left-end' });
    expect(styleWorkflowCanvasEdgeRequestSchema.parse({ shape: 'curved', fromAnchor: null })).toEqual({ shape: 'curved', fromAnchor: null });
  });

  it.each([
    ['a missing shape', { fromAnchor: null }],
    ['a shape outside the list', { shape: 'wavy' }],
    ['an anchor outside the list', { shape: 'curved', toAnchor: 'middle' }],
    ['an undeclared key (STRICT)', { shape: 'curved', label: 'x' }],
  ])('refuses %s', (_, body) => {
    expect(styleWorkflowCanvasEdgeRequestSchema.safeParse(body).success).toBe(false);
  });
});
