import { analyticsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoReportDashboardRepository } from '../mongo-report-dashboard.repository.js';
import { ReportDashboardSchema } from '../report-dashboard.schema.js';
import type { ReportDashboardDoc } from '../report-dashboard.schema.js';
import { reportDashboardRepositoryContract } from './report-dashboard.repository.contract.js';

describe('MongoReportDashboardRepository', () => {
  let db: TestDatabase;
  let dashboards: Model<ReportDashboardDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoReportDashboardRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    dashboards = db.connection.model<ReportDashboardDoc>('ReportDashboard', ReportDashboardSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([dashboards.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(analyticsEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoReportDashboardRepository(scoped(dashboards), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  reportDashboardRepositoryContract(() =>
    Promise.resolve({
      repository,
      reset: async () => {
        await Promise.all([dashboards.deleteMany({}), outbox.deleteMany({})]);
      },
      events: async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload })),
    }),
  );

  it('reads the dashboards of a product in order from its index', async () => {
    const plan = await dashboards.collection
      .find({ tenantId: toBinary(TEST_TENANT_ID), productId: toBinary('00000000-0000-7000-8000-0000000000aa') } as never)
      .sort({ _id: 1 })
      .explain('queryPlanner');
    const winning = JSON.stringify(plan['queryPlanner']);

    expect(winning).toContain('tenantId_1_productId_1__id_1');
    expect(winning).not.toContain('COLLSCAN');
  });
});
