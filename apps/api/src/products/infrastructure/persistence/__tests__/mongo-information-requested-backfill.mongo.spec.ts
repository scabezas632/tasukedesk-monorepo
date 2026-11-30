import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID, inTenant, scoped } from '../../../../../test/support/tenant.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { StatusCategory } from '../../../../shared/kernel/status-category.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { StatusCatalog } from '../../../domain/status-catalog.js';
import type { SyncRole } from '../../../domain/status-catalog.js';
import { MongoInformationRequestedBackfill } from '../mongo-information-requested-backfill.js';
import { StatusCatalogSchema } from '../status-catalog.schema.js';
import type { StatusCatalogDoc } from '../status-catalog.schema.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000c1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000c2';

/** A catalog as a process of the previous release seeds it: today's seed without the INFORMATION_REQUESTED holder. */
function legacyCatalog(productId: string, tenantId: TenantId, extra: StatusCatalogDoc['statuses'] = []) {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId, reason: 'test' } });
  const seeded = StatusCatalog.seed(productId, ctx).catalog.toSnapshot();
  const statuses = seeded.statuses
    .filter((status) => status.syncRole !== 'INFORMATION_REQUESTED')
    .map((status) => ({ id: toBinary(status.id), name: status.name, category: status.category, archived: status.archived, syncRole: status.syncRole }));
  return { _id: toBinary(productId), tenantId: toBinary(tenantId), version: 2, statuses: [...statuses, ...extra], defaultNewStatusId: toBinary(seeded.defaultNewStatusId) };
}

const loads = (doc: StatusCatalogDoc): StatusCatalog =>
  StatusCatalog.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    defaultNewStatusId: fromBinary(doc.defaultNewStatusId),
    statuses: doc.statuses.map((s) => ({ id: fromBinary(s.id), name: s.name, category: s.category as StatusCategory, archived: s.archived, syncRole: s.syncRole as SyncRole | null })),
  });

/** ADR-0125 §5, after the rolling update: a catalog a process of the previous release seeded meanwhile gets the INFORMATION_REQUESTED holder too. */
describe('MongoInformationRequestedBackfill', () => {
  let db: TestDatabase;
  let catalogs: Model<StatusCatalogDoc>;
  let backfill: MongoInformationRequestedBackfill;
  /** The driver collection, to write catalogs the aggregate refuses and read them back as stored. */
  const raw = () => db.connection.db!.collection<StatusCatalogDoc>(catalogs.collection.collectionName);

  beforeAll(async () => {
    db = await openTestDatabase();
    catalogs = db.connection.model<StatusCatalogDoc>('StatusCatalog', StatusCatalogSchema);
    await catalogs.init();
    backfill = new MongoInformationRequestedBackfill(scoped(catalogs), new FakeIdGenerator());
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await catalogs.deleteMany({});
  });

  const stored = async (productId: string): Promise<StatusCatalogDoc> => (await raw().findOne({ _id: toBinary(productId) }))!;
  const holders = (doc: StatusCatalogDoc) => doc.statuses.filter((s) => s.syncRole === 'INFORMATION_REQUESTED');

  it('adds «Información solicitada», OPEN, at the end of every catalog of the organization that lacks it, at the next version, so it loads again', async () => {
    await raw().insertMany([legacyCatalog(PRODUCT, TEST_TENANT_ID), legacyCatalog(OTHER_PRODUCT, OTHER_TENANT_ID)]);

    expect(await inTenant(TEST_TENANT_ID, () => backfill.addToCatalogsLackingIt())).toBe(1);

    const doc = await stored(PRODUCT);
    expect(doc.statuses.at(-1)).toMatchObject({ name: 'Información solicitada', category: 'OPEN', archived: false, syncRole: 'INFORMATION_REQUESTED' });
    expect(doc.version).toBe(3);
    const catalog = loads(doc);
    expect(catalog.categoryOf(catalog.syncStatusId('INFORMATION_REQUESTED'))).toBe('OPEN');
    expect(holders(await stored(OTHER_PRODUCT))).toEqual([]); // another organization's catalog waits for its own step
  });

  it('names it «Información solicitada (sistema)» when an active status already has the name, as the migration does', async () => {
    const taken = { id: toBinary('00000000-0000-7000-8000-0000000000c3'), name: ' información SOLICITADA', category: 'ON_HOLD' as const, archived: false, syncRole: null };
    await raw().insertOne(legacyCatalog(PRODUCT, TEST_TENANT_ID, [taken]));
    await inTenant(TEST_TENANT_ID, () => backfill.addToCatalogsLackingIt());
    expect(holders(await stored(PRODUCT)).map((s) => s.name)).toEqual(['Información solicitada (sistema)']);
  });

  it('is idempotent: a catalog that already has a holder of the role is left exactly as it was', async () => {
    await raw().insertOne(legacyCatalog(PRODUCT, TEST_TENANT_ID));
    await inTenant(TEST_TENANT_ID, () => backfill.addToCatalogsLackingIt());
    const once = await stored(PRODUCT);
    expect(await inTenant(TEST_TENANT_ID, () => backfill.addToCatalogsLackingIt())).toBe(0);
    expect(await stored(PRODUCT)).toEqual(once);
  });
});
