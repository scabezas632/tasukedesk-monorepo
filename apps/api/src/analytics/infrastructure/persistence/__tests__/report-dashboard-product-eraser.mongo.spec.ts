import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { copiesLeft, ERASURE_TARGET, looseModel, seedForProducts } from '../../../../../test/support/product-erasure.js';
import { inTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { reportDashboardProductEraser } from '../report-dashboard-product-eraser.js';

/** ADR-0192 §7: a deleted product takes its dashboards and the mark of its first one, and nothing of another product or another tenant. */
describe('reportDashboardProductEraser', () => {
  let db: TestDatabase;
  let eraser: ReturnType<typeof reportDashboardProductEraser>;

  beforeAll(async () => {
    db = await openTestDatabase();
    eraser = reportDashboardProductEraser({
      dashboards: scoped(looseModel(db.connection, 'report_dashboards')),
      seeds: scoped(looseModel(db.connection, 'report_dashboard_seeds')),
    });
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    for (const name of ['report_dashboards', 'report_dashboard_seeds']) await db.connection.collection(name).deleteMany({});
    await seedForProducts(db.connection, 'report_dashboards', (productId) => ({ productId }));
    await seedForProducts(db.connection, 'report_dashboard_seeds', (productId) => ({ _id: productId }), { onePerProduct: true });
  });

  it('counts the dashboards of the product, in its tenant only', async () => {
    expect(await inTenant(TEST_TENANT_ID, () => eraser.count(ERASURE_TARGET))).toEqual({ reportDashboards: 1 });
  });

  it('erases them with the mark', async () => {
    await inTenant(TEST_TENANT_ID, () => eraser.erase(ERASURE_TARGET));
    expect(await copiesLeft(db.connection, 'report_dashboards')).toEqual(['kept', 'other-tenant']);
    expect(await copiesLeft(db.connection, 'report_dashboard_seeds')).toEqual(['kept']);
  });
});
