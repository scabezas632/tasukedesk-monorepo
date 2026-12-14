import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { FIELD_REQUEST_LINK_MODEL, FIELD_REQUEST_LINKS_COLLECTION, FieldRequestLinkSchema, MongoFieldRequestLinkStore } from '../mongo-field-request-link.store.js';
import type { FieldRequestLinkDoc } from '../mongo-field-request-link.store.js';
import { fieldRequestLinkStoreContract } from './field-request-link.store.contract.js';

describe('MongoFieldRequestLinkStore', () => {
  let db: TestDatabase;
  let model: Model<FieldRequestLinkDoc>;
  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.directory.model<FieldRequestLinkDoc>(FIELD_REQUEST_LINK_MODEL, FieldRequestLinkSchema);
    await model.init();
  });
  afterAll(async () => {
    await db.close();
  });

  fieldRequestLinkStoreContract(async () => {
    await model.deleteMany({});
    return new MongoFieldRequestLinkStore(model);
  });

  it('keeps the hash, two ids and the last instant told, which is when MongoDB forgets it', async () => {
    await model.deleteMany({});
    const links = new MongoFieldRequestLinkStore(model);
    const entry = { tokenHash: 'a'.repeat(64), requestId: '00000000-0000-7000-8000-0000000000e1', tenantId: TEST_TENANT_ID };
    await links.record({ ...entry, expiresAt: new Date('2099-01-01T00:00:00.000Z') });
    await links.record({ ...entry, expiresAt: new Date('2099-01-02T00:00:00.000Z') });

    const docs = await db.directory.collection(FIELD_REQUEST_LINKS_COLLECTION).find({}).toArray();
    expect(docs).toHaveLength(1);
    expect(Object.keys(docs[0] ?? {}).sort()).toEqual(['_id', 'expiresAt', 'requestId', 'tenantId']);
    expect(docs[0]).toMatchObject({ _id: entry.tokenHash, expiresAt: new Date('2099-01-02T00:00:00.000Z') });
    expect(await model.collection.indexes()).toContainEqual(expect.objectContaining({ key: { expiresAt: 1 }, expireAfterSeconds: 0 }));
  });
});
