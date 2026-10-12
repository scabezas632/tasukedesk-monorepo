import { afterAll, beforeAll, describe } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { testTenants } from '../../../../../test/support/tenant.js';
import { TenantModels } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import type { DataLocation, TenantLocationDirectory } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import { GridFsAttachmentStore } from '../gridfs-attachment.store.js';
import { attachmentStoreContract } from './attachment-store.contract.js';

/** Every organization of these tests lives in the shared database. */
const shared: TenantLocationDirectory = {
  locationOfTenant: (): Promise<DataLocation> => Promise.resolve({ kind: 'SHARED' }),
  databaseLocations: (): Promise<DataLocation[]> => Promise.resolve([]),
};

describe('GridFsAttachmentStore (ADR-0049 §1: GridFS in the organization database)', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await openTestDatabase();
  });
  afterAll(async () => {
    await db.close();
  });

  attachmentStoreContract(() => new GridFsAttachmentStore(new TenantModels(db.connection, db.directory, testTenants, shared)));
});
