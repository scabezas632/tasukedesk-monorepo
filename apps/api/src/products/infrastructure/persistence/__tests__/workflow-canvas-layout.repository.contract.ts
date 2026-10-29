import { beforeEach, describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { WorkflowCanvasLayoutRepository } from '../../../domain/workflow-canvas-layout.repository.js';

export const PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
export const [NEW, OPEN, SOLVED] = ['00000000-0000-7000-8000-0000000000c1', '00000000-0000-7000-8000-0000000000c2', '00000000-0000-7000-8000-0000000000c3'];

export interface WorkflowCanvasLayoutWorld {
  readonly store: WorkflowCanvasLayoutRepository;
  reset(): Promise<void>;
}

/** The suite both the in-memory and the Mongo store must pass (ADR-0093 §6). */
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
  });
}
