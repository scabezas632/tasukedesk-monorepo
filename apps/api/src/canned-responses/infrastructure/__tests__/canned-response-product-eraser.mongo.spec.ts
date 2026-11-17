import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../test/support/mongo.js';
import { copiesLeft, ERASURE_TARGET, looseModel, seedForProducts } from '../../../../test/support/product-erasure.js';
import { inTenant, scoped, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { fromBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { CannedResponseFileStore } from '../../application/ports/canned-response-file.store.js';
import { CannedResponseProductEraser } from '../canned-response-product-eraser.js';

const REPLIES = 'canned_responses';
const FILES = 'canned_response_attachments';

/** ADR-0114 §3: a deleted product takes its quick replies, of every scope, and their files; nothing of another product or another tenant. */
describe('CannedResponseProductEraser (the quick replies of a deleted product)', () => {
  let db: TestDatabase;
  let deleted: string[];
  let eraser: CannedResponseProductEraser;
  const fileStore = { delete: (_: unknown, id: string) => Promise.resolve(void deleted.push(id)) } as unknown as CannedResponseFileStore;
  const logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

  beforeAll(async () => {
    db = await openTestDatabase();
    eraser = new CannedResponseProductEraser(scoped(looseModel(db.connection, REPLIES)) as never, scoped(looseModel(db.connection, FILES)) as never, fileStore, logger);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    deleted = [];
    await Promise.all([REPLIES, FILES].map((name) => db.connection.collection(name).deleteMany({})));
    await seedForProducts(db.connection, REPLIES, (productId) => ({ productId, scope: 'PERSONAL' }));
    await seedForProducts(db.connection, REPLIES, (productId) => ({ productId, scope: 'PRODUCT' }));
    // One file per reply (the same id, in another collection), in the reply's tenant: the copy of a file is the copy of its reply.
    const replies = await db.connection.collection(REPLIES).find({}).toArray();
    await db.connection.collection(FILES).insertMany(replies.map((reply) => ({ _id: reply['_id'], cannedResponseId: reply['_id'], tenantId: reply['tenantId'], seedCopy: reply['seedCopy'] }) as never));
  });

  it('counts every reply of the product, personal ones included, in its tenant only', async () => {
    expect(await inTenant(TEST_TENANT_ID, () => eraser.count(ERASURE_TARGET))).toEqual({ cannedResponses: 2 });
  });

  it('erases the replies and their file rows, and deletes their bytes only once asked after the commit', async () => {
    const erasedFiles = (await db.connection.collection(FILES).find({ seedCopy: 'erased' }).toArray()).map((doc) => fromBinary(doc['_id'] as unknown as Binary)).sort();
    const after = await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET));
    expect(await copiesLeft(db.connection, REPLIES)).toEqual(['kept', 'kept', 'other-tenant', 'other-tenant']);
    expect(await copiesLeft(db.connection, FILES)).toEqual(['kept', 'kept', 'other-tenant', 'other-tenant']);
    expect(deleted).toEqual([]);
    await after?.();
    expect(deleted.sort()).toEqual(erasedFiles);
  });
});
