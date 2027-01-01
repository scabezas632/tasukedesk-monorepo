import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { TEST_TENANT_ID, testTenants } from '../../../../../test/support/tenant.js';
import { TenantModels } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import type { DataLocation, TenantLocationDirectory } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { ATTACHMENT_CONTENTS_BUCKET, GridFsAttachmentStore } from '../gridfs-attachment.store.js';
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

  it('deletes the pieces that an upload left when its process died, which no file names', async () => {
    const attachmentId = randomUUID();
    const pieces = db.connection.collection(`${ATTACHMENT_CONTENTS_BUCKET}.chunks`);
    await pieces.insertOne({ files_id: toBinary(attachmentId), n: 0, data: Buffer.from('half of it') });
    await new GridFsAttachmentStore(new TenantModels(db.connection, db.directory, testTenants, shared)).delete({ tenantId: TEST_TENANT_ID, attachmentId });
    expect(await pieces.countDocuments({ files_id: toBinary(attachmentId) })).toBe(0);
  });
});
