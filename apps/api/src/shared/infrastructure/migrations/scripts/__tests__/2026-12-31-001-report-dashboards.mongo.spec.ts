import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { inTenant, scoped } from '../../../../../../test/support/tenant.js';
import { INITIAL_REPORT_DASHBOARD } from '../../../../../analytics/domain/initial-report-dashboard.js';
import { MongoReportDashboardRepository } from '../../../../../analytics/infrastructure/persistence/mongo-report-dashboard.repository.js';
import { MongoReportDashboardSeeds } from '../../../../../analytics/infrastructure/persistence/mongo-report-dashboard-seeds.js';
import { ReportDashboardSchema } from '../../../../../analytics/infrastructure/persistence/report-dashboard.schema.js';
import type { ReportDashboardDoc } from '../../../../../analytics/infrastructure/persistence/report-dashboard.schema.js';
import { ReportDashboardSeedSchema } from '../../../../../analytics/infrastructure/persistence/report-dashboard-seed.schema.js';
import type { ReportDashboardSeedDoc } from '../../../../../analytics/infrastructure/persistence/report-dashboard-seed.schema.js';
import { TicketDependencyFactSchema } from '../../../../../analytics/infrastructure/persistence/ticket-dependency-fact.schema.js';
import { EscalationSchema } from '../../../../../escalations/infrastructure/persistence/escalation.schema.js';
import { TenantId } from '../../../../kernel/tenant-id.js';
import { toBinary } from '../../../persistence/uuid-binary.js';
import type { Binary } from '../../../persistence/uuid-binary.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { reportDashboards } from '../2026-12-31-001-report-dashboards.js';

interface Row {
  _id: Binary;
  [field: string]: unknown;
}

const [TENANT_A, TENANT_B] = [TenantId('00000000-0000-7000-8000-00000000aaaa'), TenantId('00000000-0000-7000-8000-00000000bbbb')];
const [PRODUCT_1, PRODUCT_2] = ['00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000002'];
const COLLECTIONS = ['products', 'report_dashboards', 'report_dashboard_seeds', 'escalations', 'ticket_dependency_facts'];

/** ADR-0192 §7: every product that exists gets «General» once, and never again after somebody deleted it. */
describe('migration 2026-12-31-001-report-dashboards', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  let dashboards: MongoReportDashboardRepository;
  let seeds: MongoReportDashboardSeeds;

  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
    // Without the indexes and collections Mongoose would build: the migration builds them, and a test drops the collections.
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
      { _id: toBinary(PRODUCT_1), tenantId: toBinary(TENANT_A), name: 'Portal', version: 7 },
      { _id: toBinary(PRODUCT_2), tenantId: toBinary(TENANT_B), name: 'Billing', version: 3 },
    ]);
  });

  const of = (tenant: typeof TENANT_A, productId: string) => inTenant(tenant, async () => (await dashboards.listByProduct(productId)).map((dashboard) => dashboard.toSnapshot()));

  it('is registered for every organization location', () => {
    expect(MIGRATIONS).toContain(reportDashboards);
    expect(reportDashboards.target).toBe('organization');
  });

  it('gives every product the dashboard a new one gets, in its tenant, and marks it', async () => {
    const before = await db.collection<Row>('products').find({}).toArray();
    await reportDashboards.up(db);
    for (const [tenant, productId] of [[TENANT_A, PRODUCT_1], [TENANT_B, PRODUCT_2]] as const) {
      const [general, ...others] = await of(tenant, productId);
      expect(others).toEqual([]);
      const { name, periodDays, minimumRole, cards, version } = general ?? expect.fail('no dashboard');
      // The migration keeps its own frozen copy: read back through the repository, it is what `SeedInitialReportDashboard` writes.
      const expected = INITIAL_REPORT_DASHBOARD.cards.map((card, position) => ({ id: cards[position]?.id, ...card }));
      expect({ name, periodDays, minimumRole, cards }).toEqual({ ...INITIAL_REPORT_DASHBOARD, cards: expected });
      expect(new Set(cards.map(({ id }) => id)).size).toBe(cards.length);
      expect(version).toBe(1);
      expect(await inTenant(tenant, () => seeds.isSeeded(productId))).toBe(true);
    }
    expect(await of(TENANT_A, PRODUCT_2)).toEqual([]);
    expect(await db.collection<Row>('products').find({}).toArray()).toEqual(before);
  });

  it('adds nothing when it runs again, not even to a product whose dashboard was deleted', async () => {
    await reportDashboards.up(db);
    await db.collection('report_dashboards').deleteMany({ productId: toBinary(PRODUCT_1) });
    await reportDashboards.up(db);
    expect(await of(TENANT_A, PRODUCT_1)).toEqual([]);
    expect(await of(TENANT_B, PRODUCT_2)).toHaveLength(1);
  });

  it('leaves alone a product that already got it when it was created', async () => {
    await inTenant(TENANT_A, () => seeds.markSeeded(PRODUCT_1, PRODUCT_2, new Date()));
    await reportDashboards.up(db);
    expect(await of(TENANT_A, PRODUCT_1)).toEqual([]);
  });

  it('finishes the product a run died on, with the same dashboard', async () => {
    const dashboardId = '00000000-0000-7000-8000-0000000000d1';
    await db.collection<Row>('report_dashboard_seeds').insertOne({ _id: toBinary(PRODUCT_1), tenantId: toBinary(TENANT_A), reportDashboardId: toBinary(dashboardId), seededAt: null });
    await reportDashboards.up(db);
    await reportDashboards.up(db);
    expect((await of(TENANT_A, PRODUCT_1)).map(({ id }) => id)).toEqual([dashboardId]);
  });

  it('builds the indexes the schemas declare', async () => {
    for (const name of COLLECTIONS.slice(1)) await db.collection(name).drop().catch(() => undefined);
    await reportDashboards.up(db);
    const keysOf = async (name: string) => (await db.collection(name).indexes()).map(({ key }) => JSON.stringify(key));
    const declared = (schema: { indexes(): unknown }) => (schema.indexes() as [Record<string, number>][]).map(([key]) => JSON.stringify(key));
    for (const [name, schema, key] of [
      ['report_dashboards', ReportDashboardSchema, '{"tenantId":1,"productId":1,"_id":1}'],
      ['escalations', EscalationSchema, '{"tenantId":1,"productId":1,"openedAt":1}'],
      ['ticket_dependency_facts', TicketDependencyFactSchema, '{"tenantId":1,"dependentProductId":1,"openedAt":1}'],
    ] as const) {
      expect(await keysOf(name)).toEqual(['{"_id":1}', key]);
      expect(declared(schema)).toContain(key);
    }
  });
});
