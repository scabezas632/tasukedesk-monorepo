import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { StatusCatalog } from '../../../../products/domain/status-catalog.js';
import type { StatusCatalogSnapshot, SyncRole } from '../../../../products/domain/status-catalog.js';
import { DefaultDomainContextFactory } from '../../../kernel/domain-context.js';
import type { StatusCategory } from '../../../kernel/status-category.js';
import { TenantId } from '../../../kernel/tenant-id.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { fromBinary, toBinary } from '../../persistence/uuid-binary.js';
import type { Binary } from '../../persistence/uuid-binary.js';
import type { MigrationDb } from '../migration.js';
import { MIGRATIONS } from '../registry.js';
import { informationRequestedStatus } from '../scripts/2026-11-30-001-information-requested-status.js';

/** A stored status catalog as the Mongo adapter writes it. */
interface StatusRow {
  id: Binary;
  name: string;
  category: string;
  archived: boolean;
  syncRole: string | null;
}
interface CatalogRow {
  _id: Binary;
  tenantId: Binary;
  version: number;
  statuses: StatusRow[];
  defaultNewStatusId: Binary;
}

const TENANT = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '00000000-0000-7000-8000-0000000000e2';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000e3';
const OTHER_TENANT = '00000000-0000-7000-8000-0000000000e4';
/** An organization of the location without products yet: a product a process of the previous release creates in it still needs the step. */
const EMPTY_TENANT = '00000000-0000-7000-8000-0000000000e5';

/** A catalog as a product created before ADR-0125 has it: the seed of today without the INFORMATION_REQUESTED holder. */
function legacyCatalog(productId: string, change: (statuses: StatusRow[]) => StatusRow[] = (s) => s): CatalogRow {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TenantId(TENANT), reason: 'test' } });
  const seeded = StatusCatalog.seed(productId, ctx).catalog.toSnapshot();
  const statuses = seeded.statuses
    .filter((status) => status.syncRole !== 'INFORMATION_REQUESTED')
    .map((status) => ({ id: toBinary(status.id), name: status.name, category: status.category, archived: status.archived, syncRole: status.syncRole }));
  return { _id: toBinary(productId), tenantId: toBinary(TENANT), version: 3, statuses: change(statuses), defaultNewStatusId: toBinary(seeded.defaultNewStatusId) };
}

/** What the repository hands the domain: a catalog that does not satisfy the invariants throws here. */
const toSnapshot = (row: CatalogRow): StatusCatalogSnapshot => ({
  id: fromBinary(row._id),
  version: row.version,
  defaultNewStatusId: fromBinary(row.defaultNewStatusId),
  statuses: row.statuses.map((s) => ({ id: fromBinary(s.id), name: s.name, category: s.category as StatusCategory, archived: s.archived, syncRole: s.syncRole as SyncRole | null })),
});

/** ADR-0125 §5: every catalog gets a holder of the new INFORMATION_REQUESTED role, so it loads under the new invariant; nothing else changes. */
describe('migration 2026-11-30-001-information-requested-status', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await db.collection('status_catalogs').deleteMany({});
    await db.collection('workflows').deleteMany({});
    await db.collection('tickets').deleteMany({});
    await db.collection('scheduled_tasks').deleteMany({});
  });

  const catalogs = () => db.collection<CatalogRow>('status_catalogs');
  const stored = async (productId: string): Promise<CatalogRow> => (await catalogs().findOne({ _id: toBinary(productId) }))!;
  const holder = (row: CatalogRow) => row.statuses.filter((s) => s.syncRole === 'INFORMATION_REQUESTED');

  it('runs in every organization location, with its id, and is registered', () => {
    expect([informationRequestedStatus.id, informationRequestedStatus.target]).toEqual(['2026-11-30-001-information-requested-status', 'organization']);
    expect(MIGRATIONS).toContain(informationRequestedStatus);
  });

  it('adds «Información solicitada», OPEN, active, with the role, at the end of every catalog that lacks it, so the catalog loads again', async () => {
    await catalogs().insertMany([legacyCatalog(PRODUCT), legacyCatalog(OTHER_PRODUCT)]);
    expect(() => StatusCatalog.fromSnapshot(toSnapshot(legacyCatalog(PRODUCT)))).toThrow(/INFORMATION_REQUESTED/);

    await informationRequestedStatus.up(db);

    for (const productId of [PRODUCT, OTHER_PRODUCT]) {
      const row = await stored(productId);
      expect(row.statuses).toHaveLength(8);
      expect(row.statuses.at(-1)).toMatchObject({ name: 'Información solicitada', category: 'OPEN', archived: false, syncRole: 'INFORMATION_REQUESTED' });
      expect(row.version).toBe(4); // an optimistic writer of the previous release that read version 3 cannot overwrite it
      expect(row.tenantId).toEqual(toBinary(TENANT));
      const catalog = StatusCatalog.fromSnapshot(toSnapshot(row));
      expect(catalog.categoryOf(catalog.syncStatusId('INFORMATION_REQUESTED'))).toBe('OPEN');
    }
    const [first, second] = [holder(await stored(PRODUCT))[0]!, holder(await stored(OTHER_PRODUCT))[0]!];
    expect(fromBinary(first.id)).not.toBe(fromBinary(second.id)); // a status id of its own in each catalog
  });

  it.each([
    ['the same name', 'Información solicitada'],
    ['the name in another letter case and with blanks around it', '  INFORMACIÓN SOLICITADA '],
    ['the name with its accent typed as a combining mark', 'Información solicitada'],
  ])('names it «Información solicitada (sistema)» when an active status already has %s', async (_, name) => {
    await catalogs().insertOne(legacyCatalog(PRODUCT, (statuses) => [...statuses, { id: toBinary('00000000-0000-7000-8000-0000000000f1'), name, category: 'ON_HOLD', archived: false, syncRole: null }]));
    await informationRequestedStatus.up(db);
    expect(holder(await stored(PRODUCT)).map((s) => s.name)).toEqual(['Información solicitada (sistema)']);
    const row = await stored(PRODUCT);
    expect(() => StatusCatalog.fromSnapshot(toSnapshot(row))).not.toThrow();
  });

  it('keeps the plain name when only an ARCHIVED status has it (an archived name is free again)', async () => {
    await catalogs().insertOne(legacyCatalog(PRODUCT, (statuses) => [...statuses, { id: toBinary('00000000-0000-7000-8000-0000000000f1'), name: 'Información solicitada', category: 'OPEN', archived: true, syncRole: null }]));
    await informationRequestedStatus.up(db);
    expect(holder(await stored(PRODUCT)).map((s) => s.name)).toEqual(['Información solicitada']);
  });

  it('is idempotent: a catalog that already has a holder of the role is left exactly as it was, and a second run adds nothing', async () => {
    await catalogs().insertOne(legacyCatalog(PRODUCT));
    await informationRequestedStatus.up(db);
    const once = await stored(PRODUCT);
    await informationRequestedStatus.up(db);
    expect(await stored(PRODUCT)).toEqual(once);
    expect(holder(once)).toHaveLength(1);
  });

  it('publishes no workflow version and rewrites no ticket', async () => {
    await catalogs().insertOne(legacyCatalog(PRODUCT));
    const workflow = { _id: toBinary('00000000-0000-7000-8000-0000000000f2'), productId: toBinary(PRODUCT), number: 1, transitions: [] };
    const ticket = { _id: toBinary('00000000-0000-7000-8000-0000000000f3'), productId: toBinary(PRODUCT), state: { type: 'PRODUCT', statusCategory: 'OPEN' } };
    await db.collection<{ _id: Binary }>('workflows').insertOne(workflow);
    await db.collection<{ _id: Binary }>('tickets').insertOne(ticket);
    await informationRequestedStatus.up(db);
    expect(await db.collection('workflows').find({}).toArray()).toEqual([workflow]);
    expect(await db.collection('tickets').find({}).toArray()).toEqual([ticket]);
  });

  it('schedules the post-rollout step once per organization of the location, one without catalogs included, an hour from now', async () => {
    const other = { ...legacyCatalog(OTHER_PRODUCT), tenantId: toBinary(OTHER_TENANT) };
    await catalogs().insertMany([legacyCatalog(PRODUCT), other]);
    const before = Date.now();
    await informationRequestedStatus.up(db, { tenantIds: [toBinary(TENANT), toBinary(EMPTY_TENANT)] });
    await informationRequestedStatus.up(db, { tenantIds: [toBinary(TENANT), toBinary(EMPTY_TENANT)] });
    const tasks = await db.collection('scheduled_tasks').find({ type: 'products.finish-information-requested-rollout' }).toArray();
    expect(tasks.map((task) => fromBinary(task['tenantId'] as Binary)).sort()).toEqual([TENANT, OTHER_TENANT, EMPTY_TENANT].sort());
    for (const task of tasks) {
      expect(task).toMatchObject({ payload: {}, status: 'PENDING', attempts: 0, dedupeKey: 'products.finish-information-requested-rollout' });
      expect((task['runAt'] as Date).getTime()).toBeGreaterThanOrEqual(before + 3_600_000);
    }
  });

  it('does nothing on a location without catalogs', async () => {
    await expect(informationRequestedStatus.up(db)).resolves.toBeUndefined();
    expect(await catalogs().countDocuments()).toBe(0);
  });
});
