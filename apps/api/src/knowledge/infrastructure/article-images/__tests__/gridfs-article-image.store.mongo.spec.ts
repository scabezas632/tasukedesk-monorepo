import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { TEST_TENANT_ID, testTenants } from '../../../../../test/support/tenant.js';
import { TenantModels } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import type { DataLocation, TenantLocationDirectory } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { ARTICLE_IMAGES_BUCKET, GridFsArticleImageStore } from '../gridfs-article-image.store.js';
import { articleImageStoreContract, webp } from './article-image-store.contract.js';

/** Every organization of these tests lives in the shared database. */
const shared: TenantLocationDirectory = {
  locationOfTenant: (): Promise<DataLocation> => Promise.resolve({ kind: 'SHARED' }),
  databaseLocations: (): Promise<DataLocation[]> => Promise.resolve([]),
};

describe('GridFsArticleImageStore (ADR-0170 §1: a bucket of its own in the database of the organization)', () => {
  let db: TestDatabase;
  let store: GridFsArticleImageStore;
  beforeAll(async () => {
    db = await openTestDatabase();
    store = new GridFsArticleImageStore(new TenantModels(db.connection, db.directory, testTenants, shared));
  });
  afterAll(async () => {
    await db.close();
  });

  articleImageStoreContract(() => store);

  it('keeps one file per image, named by its id and stamped with the organization', async () => {
    const id = randomUUID();
    await store.put(TEST_TENANT_ID, id, webp(1));
    await store.put(TEST_TENANT_ID, id, webp(2));
    const files = await db.connection.collection(`${ARTICLE_IMAGES_BUCKET}.files`).find({ _id: toBinary(id) }).toArray();
    expect(files.map((file) => [file['filename'] as string, fromBinary((file['metadata'] as { tenantId: Binary }).tenantId)])).toEqual([[id, TEST_TENANT_ID]]);
    expect(await db.connection.collection(`${ARTICLE_IMAGES_BUCKET}.chunks`).countDocuments({ files_id: toBinary(id) })).toBe(1);
  });
});
