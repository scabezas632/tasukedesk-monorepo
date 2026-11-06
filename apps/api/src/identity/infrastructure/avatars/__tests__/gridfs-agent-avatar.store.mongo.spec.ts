import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID, testTenants } from '../../../../../test/support/tenant.js';
import { TenantModels } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import type { DataLocation, TenantLocationDirectory } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import { fromBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { AGENT_AVATARS_BUCKET, GridFsAgentAvatarStore } from '../gridfs-agent-avatar.store.js';
import { agentAvatarStoreContract } from './agent-avatar-store.contract.js';

/** Every organization of these tests lives in the shared database. */
const shared: TenantLocationDirectory = {
  locationOfTenant: (): Promise<DataLocation> => Promise.resolve({ kind: 'SHARED' }),
  databaseLocations: (): Promise<DataLocation[]> => Promise.resolve([]),
};

const ADA = '00000000-0000-7000-8000-0000000000a1';
const AVATAR = { webp256: Uint8Array.of(0x52, 0x49, 0x46, 0x46, 1), webp64: Uint8Array.of(0x52, 0x49, 0x46, 0x46, 2) };

describe('GridFsAgentAvatarStore (ADR-0102 §2.4: the agent_avatars bucket in the organization database)', () => {
  let db: TestDatabase;
  let store: GridFsAgentAvatarStore;
  beforeAll(async () => {
    db = await openTestDatabase();
    store = new GridFsAgentAvatarStore(new TenantModels(db.connection, db.directory, testTenants, shared));
  });
  afterAll(async () => {
    await db.close();
  });

  agentAvatarStoreContract(() => store);

  it('keeps each variant as a file of its own bucket, named by ids and stamped with the organization, never a person\'s data', async () => {
    await store.put({ tenantId: TEST_TENANT_ID, agentId: ADA.toUpperCase(), version: 5 }, AVATAR);
    const files = await db.connection.collection(`${AGENT_AVATARS_BUCKET}.files`).find({ 'metadata.version': 5 }).toArray();
    expect(files.map((file) => file['filename'] as string).sort()).toEqual([`${ADA}/5-256`, `${ADA}/5-64`]);
    for (const file of files) {
      const metadata = file['metadata'] as Record<string, unknown>;
      expect(fromBinary(metadata['tenantId'] as never)).toBe(TEST_TENANT_ID);
      expect(fromBinary(metadata['agentId'] as never)).toBe(ADA);
      expect(file['contentType'] ?? metadata['contentType']).toBe('image/webp');
    }
  });

  it('never deletes the file of another organization with the same agent and version', async () => {
    const key = { agentId: ADA, version: 9 };
    await store.put({ tenantId: OTHER_TENANT_ID, ...key }, AVATAR);
    await store.put({ tenantId: TEST_TENANT_ID, ...key }, AVATAR);
    await store.delete({ tenantId: TEST_TENANT_ID, ...key });
    expect((await store.open({ tenantId: OTHER_TENANT_ID, ...key }, 64)).isSome()).toBe(true);
  });
});
