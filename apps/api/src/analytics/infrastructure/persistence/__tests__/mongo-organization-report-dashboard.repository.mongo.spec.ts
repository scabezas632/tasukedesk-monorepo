import { analyticsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoOrganizationReportDashboardRepository } from '../mongo-organization-report-dashboard.repository.js';
import { OrganizationReportDashboardProductEraser } from '../organization-report-dashboard-product-eraser.js';
import { OrganizationReportDashboardSchema } from '../organization-report-dashboard.schema.js';
import type { OrganizationReportDashboardDoc } from '../organization-report-dashboard.schema.js';
import { organizationReportDashboardRepositoryContract } from './organization-report-dashboard.repository.contract.js';

describe('the organization report dashboards in MongoDB', () => {
  let db: TestDatabase;
  let dashboards: Model<OrganizationReportDashboardDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoOrganizationReportDashboardRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    dashboards = db.connection.model<OrganizationReportDashboardDoc>('OrganizationReportDashboard', OrganizationReportDashboardSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([dashboards.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(analyticsEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoOrganizationReportDashboardRepository(scoped(dashboards), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  describe('MongoOrganizationReportDashboardRepository', () => {
    organizationReportDashboardRepositoryContract(() =>
      Promise.resolve({
        repository,
        reset: async () => {
          await Promise.all([dashboards.deleteMany({}), outbox.deleteMany({})]);
        },
        events: async () =>
          (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload, productId: row.productId === null ? null : fromBinary(row.productId) })),
      }),
    );

    it('reads the dashboards of the organization in order from its index', async () => {
      const plan = await dashboards.collection.find({ tenantId: toBinary(TEST_TENANT_ID) } as never).sort({ _id: 1 }).explain('queryPlanner');
      const winning = JSON.stringify(plan['queryPlanner']);
      expect(winning).toContain('tenantId_1__id_1');
      expect(winning).not.toContain('COLLSCAN');
    });
  });

  describe('a deleted product (ADR-0115 §3)', () => {
    const [GONE, KEPT] = ['00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000a2'];
    const row = (n: number, productIds: readonly string[], tenantId = TEST_TENANT_ID) => ({
      _id: toBinary(`00000000-0000-7000-8000-0000000000d${String(n)}`),
      version: 1,
      tenantId: toBinary(tenantId),
      productIds: productIds.map(toBinary),
      name: 'Todos',
      periodDays: 30,
      minimumRole: 'AGENT',
      cards: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const left = async () => (await dashboards.find().sort({ _id: 1 }).lean()).map(({ version, productIds }) => [version, productIds.map(fromBinary)]);

    beforeEach(async () => {
      await dashboards.deleteMany({});
      await dashboards.insertMany([row(1, [GONE, KEPT]), row(2, [KEPT]), row(3, [GONE]), row(4, [GONE, KEPT], OTHER_TENANT_ID)]);
    });

    it('leaves the list of every dashboard of its tenant, at a new version, and takes the ones it leaves with no product', async () => {
      const eraser = new OrganizationReportDashboardProductEraser(scoped(dashboards));
      const target = { tenantId: TEST_TENANT_ID, productId: GONE };
      await inTenant(TEST_TENANT_ID, async () => {
        expect(await eraser.count()).toEqual({});
        await eraser.erase(target);
      });
      expect(await left()).toEqual([[2, [KEPT]], [1, [KEPT]], [1, [GONE, KEPT]]]);
    });
  });
});
