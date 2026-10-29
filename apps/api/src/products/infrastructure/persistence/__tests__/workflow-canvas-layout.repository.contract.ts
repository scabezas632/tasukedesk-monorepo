import { beforeEach, describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { CanvasEdgeStyle } from '../../../domain/workflow-canvas-layout.js';
import type { WorkflowCanvasLayoutRepository } from '../../../domain/workflow-canvas-layout.repository.js';

export const PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
export const [NEW, OPEN, SOLVED] = ['00000000-0000-7000-8000-0000000000c1', '00000000-0000-7000-8000-0000000000c2', '00000000-0000-7000-8000-0000000000c3'];

export interface WorkflowCanvasLayoutWorld {
  readonly store: WorkflowCanvasLayoutRepository;
  reset(): Promise<void>;
}

const STRAIGHT: CanvasEdgeStyle = { shape: 'straight', fromAnchor: 'right-end', toAnchor: 'left-start' };
const CURVED: CanvasEdgeStyle = { shape: 'curved', fromAnchor: null, toAnchor: 'top-center' };

/** The suite both the in-memory and the Mongo store must pass (ADR-0093 §6, ADR-0094 §3). */
export function workflowCanvasLayoutRepositoryContract(make: () => Promise<WorkflowCanvasLayoutWorld>): void {
  let store: WorkflowCanvasLayoutRepository;
  beforeEach(async () => {
    const world = await make();
    await world.reset();
    store = world.store;
  });

  describe('WorkflowCanvasLayoutRepository contract', () => {
    it('answers an empty layout for a product nobody arranged', async () => {
      expect((await store.findByProduct(PRODUCT)).positionsOf([NEW, OPEN])).toEqual(new Map());
    });

    it('places a node and reads it back by any spelling of the ids', async () => {
      await store.placeNode(PRODUCT.toUpperCase(), NEW.toUpperCase(), { x: 12.5, y: -40 });
      expect((await store.findByProduct(PRODUCT)).positionsOf([NEW])).toEqual(new Map([[NEW, { x: 12.5, y: -40 }]]));
    });

    it('writes one node without touching the others, and the last write of a node wins', async () => {
      await store.placeNode(PRODUCT, NEW, { x: 0, y: 0 });
      await store.placeNode(PRODUCT, OPEN, { x: 200, y: 0 });
      await store.placeNode(PRODUCT, NEW, { x: 10, y: 90 });
      expect((await store.findByProduct(PRODUCT)).positionsOf([NEW, OPEN, SOLVED])).toEqual(new Map([[NEW, { x: 10, y: 90 }], [OPEN, { x: 200, y: 0 }]]));
    });

    it('keeps the layouts of two products apart', async () => {
      await store.placeNode(PRODUCT, NEW, { x: 1, y: 2 });
      expect((await store.findByProduct(OTHER_PRODUCT)).positionsOf([NEW])).toEqual(new Map());
    });

    it('never throws on a value that is not an id', async () => {
      await store.placeNode('nope', NEW, { x: 1, y: 2 });
      await store.placeNode(PRODUCT, 'nope', { x: 1, y: 2 });
      expect((await store.findByProduct('nope')).positionsOf([NEW])).toEqual(new Map());
      expect((await store.findByProduct(PRODUCT)).positionsOf(['nope'])).toEqual(new Map());
    });

    it('keeps the layout of one organization out of another (ADR-0030)', async () => {
      await store.placeNode(PRODUCT, NEW, { x: 1, y: 2 });
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await store.findByProduct(PRODUCT)).positionsOf([NEW])).toEqual(new Map());
      });
    });

    it('styles one arrow by its pair of statuses and reads it back by any spelling of the ids', async () => {
      await store.styleEdge(PRODUCT.toUpperCase(), NEW.toUpperCase(), OPEN.toUpperCase(), STRAIGHT);
      expect((await store.findByProduct(PRODUCT)).edgesAmong([NEW, OPEN])).toEqual([{ fromStatusId: NEW, toStatusId: OPEN, style: STRAIGHT }]);
    });

    it('writes one arrow without touching the others nor the nodes, and the last write of an arrow wins', async () => {
      await store.placeNode(PRODUCT, NEW, { x: 5, y: 5 });
      await store.styleEdge(PRODUCT, NEW, OPEN, STRAIGHT);
      await store.styleEdge(PRODUCT, OPEN, NEW, STRAIGHT);
      await store.styleEdge(PRODUCT, NEW, OPEN, CURVED);
      const layout = await store.findByProduct(PRODUCT);
      expect(layout.edgesAmong([NEW, OPEN])).toEqual([{ fromStatusId: NEW, toStatusId: OPEN, style: CURVED }, { fromStatusId: OPEN, toStatusId: NEW, style: STRAIGHT }]);
      expect(layout.positionsOf([NEW])).toEqual(new Map([[NEW, { x: 5, y: 5 }]]));
    });

    it('keeps the arrow styles of two products and two organizations apart, and never throws on a value that is not an id', async () => {
      await store.styleEdge(PRODUCT, NEW, OPEN, STRAIGHT);
      await store.styleEdge('nope', NEW, OPEN, STRAIGHT);
      await store.styleEdge(PRODUCT, 'nope', OPEN, STRAIGHT);
      await store.styleEdge(PRODUCT, NEW, 'nope', STRAIGHT);
      expect((await store.findByProduct(OTHER_PRODUCT)).edgesAmong([NEW, OPEN])).toEqual([]);
      expect((await store.findByProduct(PRODUCT)).edgesAmong([NEW, OPEN, SOLVED])).toHaveLength(1);
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await store.findByProduct(PRODUCT)).edgesAmong([NEW, OPEN])).toEqual([]);
      });
    });
  });
}
