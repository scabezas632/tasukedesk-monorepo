import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../../test/support/result.js';
import { inTenant, scoped } from '../../../../../../test/support/tenant.js';
import { ReportDashboard } from '../../../../../analytics/domain/report-dashboard.js';
import { MongoReportDashboardRepository } from '../../../../../analytics/infrastructure/persistence/mongo-report-dashboard.repository.js';
import { toReportDashboardDocument } from '../../../../../analytics/infrastructure/persistence/report-dashboard.mapper.js';
import { MongoReportDashboardSeeds } from '../../../../../analytics/infrastructure/persistence/mongo-report-dashboard-seeds.js';
import { OrganizationReportDashboardSchema } from '../../../../../analytics/infrastructure/persistence/organization-report-dashboard.schema.js';
import { ReportDashboardSchema } from '../../../../../analytics/infrastructure/persistence/report-dashboard.schema.js';
import type { ReportDashboardDoc } from '../../../../../analytics/infrastructure/persistence/report-dashboard.schema.js';
import { ReportDashboardSeedSchema } from '../../../../../analytics/infrastructure/persistence/report-dashboard-seed.schema.js';
import type { ReportDashboardSeedDoc } from '../../../../../analytics/infrastructure/persistence/report-dashboard-seed.schema.js';
import { DefaultDomainContextFactory } from '../../../../kernel/domain-context.js';
import { TenantId } from '../../../../kernel/tenant-id.js';
import { DEFAULT_TIME_IN_STATUS_REPORT_SETTINGS } from '../../../../kernel/time-in-status-report-settings.js';
import { toBinary } from '../../../persistence/uuid-binary.js';
import type { Binary } from '../../../persistence/uuid-binary.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { reportDashboards } from '../2026-12-31-001-report-dashboards.js';
import { timeInStatusDashboards } from '../2027-01-01-001-time-in-status-dashboards.js';

interface Row {
  _id: Binary;
  [field: string]: unknown;
}

const [TENANT_A, TENANT_B] = [TenantId('00000000-0000-7000-8000-00000000aaaa'), TenantId('00000000-0000-7000-8000-00000000bbbb')];
const [PRODUCT_1, PRODUCT_2] = ['00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002'];
const DASHBOARD = '00000000-0000-7000-8000-0000000000d1';
const NAME = 'Tiempo en estado';
const COLLECTIONS = ['products', 'report_dashboards', 'report_dashboard_seeds', 'organization_report_dashboards'];

/** ADR-0192 §8: the page «Tiempo en estado» goes, and every product that had it gets a dashboard that says the same to the same people. */
describe('migration 2027-01-01-001-time-in-status-dashboards', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  let dashboards: MongoReportDashboardRepository;
  let seeds: MongoReportDashboardSeeds;

  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
    const model = database.connection.model<ReportDashboardDoc>('ReportDashboard', ReportDashboardSchema.clone().set('autoIndex', false).set('autoCreate', false));
    const marks = database.connection.model<ReportDashboardSeedDoc>('ReportDashboardSeed', ReportDashboardSeedSchema.clone().set('autoIndex', false).set('autoCreate', false));
    dashboards = new MongoReportDashboardRepository(scoped(model), {} as never);
    seeds = new MongoReportDashboardSeeds(scoped(marks));
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await Promise.all(COLLECTIONS.map((name) => db.collection(name).deleteMany({})));
    await db.collection<Row>('products').insertMany([
      { _id: toBinary(PRODUCT_1), tenantId: toBinary(TENANT_A), name: 'Portal', version: 7, timeInStatusReport: { minimumRole: 'AGENT' } },
      { _id: toBinary(PRODUCT_2), tenantId: toBinary(TENANT_B), name: 'Billing', version: 3 },
    ]);
    await reportDashboards.up(db); // every installation ran it first
  });

  const of = (tenant: typeof TENANT_A, productId: string) => inTenant(tenant, async () => (await dashboards.listByProduct(productId)).map((dashboard) => dashboard.toSnapshot()));
  const named = async (tenant: typeof TENANT_A, productId: string) => (await of(tenant, productId)).filter(({ name }) => name === NAME);

  it('is registered for every organization location, after the one of the dashboards', () => {
    expect(timeInStatusDashboards.target).toBe('organization');
    expect(MIGRATIONS.indexOf(timeInStatusDashboards)).toBeGreaterThan(MIGRATIONS.indexOf(reportDashboards));
  });

  it('gives every product one, for the roles that saw its page: the ones its admin chose, or its admins', async () => {
    const before = await db.collection<Row>('products').find({}).toArray();
    await timeInStatusDashboards.up(db);
    expect((await of(TENANT_A, PRODUCT_1)).map(({ name, minimumRole }) => [name, minimumRole])).toEqual([['General', 'SUPERVISOR'], [NAME, 'AGENT']]);
    expect((await of(TENANT_B, PRODUCT_2)).map(({ name, minimumRole }) => [name, minimumRole])).toEqual([['General', 'SUPERVISOR'], [NAME, DEFAULT_TIME_IN_STATUS_REPORT_SETTINGS.minimumRole]]);
    expect(await of(TENANT_A, PRODUCT_2)).toEqual([]);
    expect(await db.collection<Row>('products').find({}).toArray()).toEqual(before);
  });

  it('shows what the page did: the time in each category and in each status, on both clocks, and one anybody could have made', async () => {
    await timeInStatusDashboards.up(db);
    const [dashboard] = await named(TENANT_A, PRODUCT_1);
    const { name, periodDays, minimumRole, cards, version } = dashboard ?? expect.fail('no dashboard');
    expect(version).toBe(1);
    expect(new Set(cards.map(({ id }) => id)).size).toBe(4);
    expect(cards.map(({ measure, hours, groupings, shape }) => [measure, hours, groupings, shape])).toEqual([
      ['TIME_IN_STATUS', 'ELAPSED', [{ by: 'STATUS_CATEGORY' }], 'TABLE'],
      ['TIME_IN_STATUS', 'BUSINESS', [{ by: 'STATUS_CATEGORY' }], 'TABLE'],
      ['TIME_IN_STATUS', 'ELAPSED', [{ by: 'STATUS' }], 'TABLE'],
      ['TIME_IN_STATUS', 'BUSINESS', [{ by: 'STATUS' }], 'TABLE'],
    ]);
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TENANT_A, reason: 'test' } });
    const content = cards.map(({ title, measure, hours, groupings, filters, shape, place }) => ({ title, measure, hours, groupings, filters, shape, place }));
    expectOk(ReportDashboard.create(PRODUCT_1, { name, periodDays, minimumRole, cards: content }, ctx));
  });

  it('stores what the repository would, so that the first edit changes nothing else', async () => {
    await timeInStatusDashboards.up(db);
    const [dashboard] = await named(TENANT_A, PRODUCT_1);
    const { tenantId, version, ...stored } = (await db.collection<Row>('report_dashboards').findOne({ productId: toBinary(PRODUCT_1), name: NAME })) ?? expect.fail('no dashboard');
    expect([tenantId, version]).toEqual([toBinary(TENANT_A), 1]);
    expect(stored).toEqual(toReportDashboardDocument(dashboard ?? expect.fail('no dashboard')));
  });

  it('adds nothing when it runs again, not even to a product whose dashboard was deleted', async () => {
    await timeInStatusDashboards.up(db);
    await db.collection('report_dashboards').deleteMany({ productId: toBinary(PRODUCT_1), name: NAME });
    await timeInStatusDashboards.up(db);
    expect(await named(TENANT_A, PRODUCT_1)).toEqual([]);
    expect(await named(TENANT_B, PRODUCT_2)).toHaveLength(1);
  });

  it('finishes the product a run died on, with the same dashboard', async () => {
    await db.collection<Row>('report_dashboard_seeds').updateOne({ _id: toBinary(PRODUCT_1) }, { $set: { timeInStatus: { reportDashboardId: toBinary(DASHBOARD), seededAt: null } } });
    await timeInStatusDashboards.up(db);
    await timeInStatusDashboards.up(db);
    expect((await named(TENANT_A, PRODUCT_1)).map(({ id }) => id)).toEqual([DASHBOARD]);
  });

  it('leaves alone a product that was just created: it never had the page, and its mark would keep «General» from it', async () => {
    await db.collection('report_dashboard_seeds').deleteMany({ _id: toBinary(PRODUCT_1) });
    await db.collection('report_dashboards').deleteMany({ productId: toBinary(PRODUCT_1) });
    await timeInStatusDashboards.up(db);
    expect(await of(TENANT_A, PRODUCT_1)).toEqual([]);
    expect(await inTenant(TENANT_A, () => seeds.isSeeded(PRODUCT_1))).toBe(false);
  });

  it('builds the index of the dashboards of several products that its schema declares', async () => {
    await db.collection('organization_report_dashboards').drop().catch(() => undefined);
    await timeInStatusDashboards.up(db);
    const keys = (await db.collection('organization_report_dashboards').indexes()).map(({ key }) => JSON.stringify(key));
    expect(keys).toEqual(['{"_id":1}', '{"tenantId":1,"_id":1}']);
    expect((OrganizationReportDashboardSchema.indexes() as unknown as [Record<string, number>][]).map(([key]) => JSON.stringify(key))).toEqual(['{"tenantId":1,"_id":1}']);
  });
});
