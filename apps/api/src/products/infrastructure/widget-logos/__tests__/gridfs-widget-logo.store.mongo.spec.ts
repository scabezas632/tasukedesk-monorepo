import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { TEST_TENANT_ID, testTenants } from '../../../../../test/support/tenant.js';
import { TenantModels } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import type { DataLocation, TenantLocationDirectory } from '../../../../shared/infrastructure/persistence/tenant-models.js';
import { fromBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { GridFsWidgetLogoStore, WIDGET_LOGOS_BUCKET } from '../gridfs-widget-logo.store.js';
import { widgetLogoStoreContract } from './widget-logo-store.contract.js';

/** Every organization of these tests lives in the shared database. */
const shared: TenantLocationDirectory = {
  locationOfTenant: (): Promise<DataLocation> => Promise.resolve({ kind: 'SHARED' }),
  databaseLocations: (): Promise<DataLocation[]> => Promise.resolve([]),
};

describe('GridFsWidgetLogoStore (ADR-0107 §21: the widget_logos bucket in the organization database)', () => {
  let db: TestDatabase;
  let store: GridFsWidgetLogoStore;
  beforeAll(async () => {
    db = await openTestDatabase();
    store = new GridFsWidgetLogoStore(new TenantModels(db.connection, db.directory, testTenants, shared));
  });
  afterAll(async () => {
    await db.close();
  });

  widgetLogoStoreContract(() => store);

  it('keeps a logo as a file of its own bucket, named by its reference and stamped with the organization, never the uploaded name', async () => {
    const ref = await store.put(TEST_TENANT_ID, { bytes: Uint8Array.of(0x52, 0x49, 0x46, 0x46, 42), contentType: 'image/webp' });
    const files = await db.connection.collection(`${WIDGET_LOGOS_BUCKET}.files`).find({ filename: ref }).toArray();
    expect(files).toHaveLength(1);
    const metadata = files[0]?.['metadata'] as Record<string, unknown>;
    expect([fromBinary(metadata['tenantId'] as never), metadata['contentType']]).toEqual([TEST_TENANT_ID, 'image/webp']);
  });
});
