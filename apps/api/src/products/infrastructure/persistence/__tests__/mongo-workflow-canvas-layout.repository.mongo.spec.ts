import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoWorkflowCanvasLayoutRepository } from '../mongo-workflow-canvas-layout.repository.js';
import { WorkflowCanvasLayoutSchema } from '../workflow-canvas-layout.schema.js';
import type { WorkflowCanvasLayoutDoc } from '../workflow-canvas-layout.schema.js';
import { NEW, OPEN, PRODUCT, SOLVED, workflowCanvasLayoutRepositoryContract } from './workflow-canvas-layout.repository.contract.js';

describe('MongoWorkflowCanvasLayoutRepository', () => {
  let db: TestDatabase;
  let layouts: Model<WorkflowCanvasLayoutDoc>;
  let store: MongoWorkflowCanvasLayoutRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    layouts = db.connection.model<WorkflowCanvasLayoutDoc>('WorkflowCanvasLayout', WorkflowCanvasLayoutSchema);
    await layouts.init();
    store = new MongoWorkflowCanvasLayoutRepository(scoped(layouts));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await layouts.deleteMany({});
  };

  workflowCanvasLayoutRepositoryContract(() => Promise.resolve({ store, reset }));

  it('keeps one document per product, its id a BSON UUID, with the nodes keyed by status id', async () => {
    await reset();
    await store.placeNode(PRODUCT, NEW, { x: 1, y: 2 });
    await store.placeNode(PRODUCT, OPEN, { x: 3, y: 4 });
    const raw = await layouts.collection.find({}).toArray();
    expect(raw).toHaveLength(1);
    expect(Object.keys(raw[0] ?? {}).sort()).toEqual(['_id', 'edges', 'nodes', 'tenantId']);
    expect((raw[0]?._id as unknown as { sub_type: number }).sub_type).toBe(4);
    expect(raw[0]?.nodes).toEqual({ [NEW]: { x: 1, y: 2 }, [OPEN]: { x: 3, y: 4 } });
  });

  it('keeps the arrow styles in the same document, keyed by the pair of statuses, and reads a document stored before arrows had styles', async () => {
    await reset();
    await layouts.collection.insertOne({ _id: toBinary(PRODUCT), tenantId: toBinary(TEST_TENANT_ID), nodes: { [NEW]: { x: 1, y: 2 } } } as never);
    expect((await store.findByProduct(PRODUCT)).edgesAmong([NEW, OPEN])).toEqual([]);
    await store.styleEdge(PRODUCT, NEW, OPEN, { shape: 'straight', fromAnchor: 'bottom-start', toAnchor: null });
    const raw = await layouts.collection.find({}).toArray();
    expect(raw).toHaveLength(1);
    expect(raw[0]?.nodes).toEqual({ [NEW]: { x: 1, y: 2 } });
    expect(raw[0]?.edges).toEqual({ [`${NEW}>${OPEN}`]: { shape: 'straight', fromAnchor: 'bottom-start', toAnchor: null } });
  });

  it('skips every stored arrow style it cannot read and still answers the readable ones', async () => {
    await reset();
    await layouts.collection.insertOne({
      _id: toBinary(PRODUCT),
      tenantId: toBinary(TEST_TENANT_ID),
      nodes: {},
      edges: {
        [`${OPEN}>${NEW}`]: { shape: 'straight', fromAnchor: 'left-start', toAnchor: null },
        [`${NEW}>${OPEN}`]: { shape: 'wavy', fromAnchor: null, toAnchor: null },
        [`${NEW}>${SOLVED}`]: null,
        [`${SOLVED}>${NEW}`]: 'curved',
        [`${OPEN}>${SOLVED}`]: { shape: 'curved', fromAnchor: 'middle', toAnchor: null },
        'no-pair': { shape: 'curved', fromAnchor: null, toAnchor: null },
      },
    } as never);
    expect((await store.findByProduct(PRODUCT)).edgesAmong([NEW, OPEN, SOLVED])).toEqual([
      { fromStatusId: OPEN, toStatusId: NEW, style: { shape: 'straight', fromAnchor: 'left-start', toAnchor: null } },
    ]);
  });

  it('lets concurrent writes of different nodes all land (atomic per-node update)', async () => {
    await reset();
    const ids = Array.from({ length: 12 }, (_, i) => `00000000-0000-7000-8000-0000000001${String(i).padStart(2, '0')}`);
    await Promise.all(ids.map((id, i) => store.placeNode(PRODUCT, id, { x: i, y: i })));
    expect((await store.findByProduct(PRODUCT)).positionsOf(ids).size).toBe(ids.length);
  });
});
