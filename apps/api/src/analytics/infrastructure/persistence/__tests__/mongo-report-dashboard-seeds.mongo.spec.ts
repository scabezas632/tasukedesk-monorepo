import type { Model } from 'mongoose';
import { reportDashboardSeedsContract } from './report-dashboard-seeds.contract.js';
import { afterAll, beforeAll, beforeEach, describe } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { MongoReportDashboardSeeds } from '../mongo-report-dashboard-seeds.js';
import { ReportDashboardSeedSchema } from '../report-dashboard-seed.schema.js';
import type { ReportDashboardSeedDoc } from '../report-dashboard-seed.schema.js';

describe('MongoReportDashboardSeeds', () => {
  let db: TestDatabase;
  let model: Model<ReportDashboardSeedDoc>;
  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<ReportDashboardSeedDoc>('ReportDashboardSeed', ReportDashboardSeedSchema);
    await model.init();
  });
  beforeEach(async () => {
    await model.deleteMany({});
  });
  afterAll(async () => {
    await db.close();
  });
  reportDashboardSeedsContract(() => new MongoReportDashboardSeeds(scoped(model)));
});
