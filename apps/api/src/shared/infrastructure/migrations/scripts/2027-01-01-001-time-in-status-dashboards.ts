import { UuidV7IdGenerator } from '../../uuid-v7-id-generator.js';
import { toBinary } from '../../persistence/uuid-binary.js';
import type { Binary } from '../../persistence/uuid-binary.js';
import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names and values as they were when it was written, never imported from code that may change (its spec checks them against it). */
const PRODUCTS = 'products';
const DASHBOARDS = 'report_dashboards';
const SEEDS = 'report_dashboard_seeds';
const ORGANIZATION_DASHBOARDS = 'organization_report_dashboards';
/** Who saw the page of a product whose admin never chose. */
const DEFAULT_ROLE = 'PRODUCT_ADMIN';

const card = (title: string, hours: string, by: string, [x, y, w, h]: readonly [number, number, number, number]) =>
  ({ title, measure: 'TIME_IN_STATUS', hours, groupings: [{ by }], filters: [], shape: 'TABLE', place: { x, y, w, h } });
const CARDS = [
  card('Tiempo por categoría', 'ELAPSED', 'STATUS_CATEGORY', [0, 0, 12, 10]),
  card('Tiempo por categoría, en horas hábiles', 'BUSINESS', 'STATUS_CATEGORY', [12, 0, 12, 10]),
  card('Tiempo por estado', 'ELAPSED', 'STATUS', [0, 10, 12, 14]),
  card('Tiempo por estado, en horas hábiles', 'BUSINESS', 'STATUS', [12, 10, 12, 14]),
];

interface ProductRow {
  _id: Binary;
  tenantId: Binary;
  timeInStatusReport?: { minimumRole?: string } | null;
}
interface SeedRow {
  _id: Binary;
  timeInStatus?: { reportDashboardId: Binary; seededAt: Date | null };
}

/**
 * ADR-0192 §8: the page «Tiempo en estado» is gone, so every product that had it gets a dashboard of that name with the same figures, for the least role its page was
 * for. It is marked beside «General», in the `report_dashboard_seeds` of the product and in the same way: the mark is written first, with no `seededAt`, so a run that
 * dies half way is finished with the same dashboard, and one somebody deleted never comes back. A product with no mark of «General» was just created and its event is
 * still to be handled: it gets «General» and no more, as every new one, and a mark of ours would take that one from it. No event is recorded, as for every migration.
 *
 * It also builds, on EVERY location, the index of the dashboards of several products, which the schema declares too. It only adds: no product changes.
 */
export const timeInStatusDashboards: Migration = {
  id: '2027-01-01-001-time-in-status-dashboards',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    await db.collection(ORGANIZATION_DASHBOARDS).createIndex({ tenantId: 1, _id: 1 });
    const seeds = db.collection<SeedRow>(SEEDS);
    const dashboards = db.collection<{ _id: Binary }>(DASHBOARDS);
    const ids = new UuidV7IdGenerator();
    for await (const { _id: productId, tenantId, timeInStatusReport } of db.collection<ProductRow>(PRODUCTS).find({}, { projection: { _id: 1, tenantId: 1, timeInStatusReport: 1 } })) {
      const now = new Date();
      await seeds.updateOne({ _id: productId, timeInStatus: { $exists: false } }, { $set: { timeInStatus: { reportDashboardId: toBinary(ids.next()), seededAt: null } } });
      const mark = (await seeds.findOne({ _id: productId }))?.timeInStatus;
      if (mark === undefined || mark.seededAt !== null) continue;
      const cards = CARDS.map((content) => ({ id: toBinary(ids.next()), ...content }));
      const minimumRole = timeInStatusReport?.minimumRole ?? DEFAULT_ROLE;
      const dashboard = { version: 1, tenantId, productId, name: 'Tiempo en estado', periodDays: 30, minimumRole, cards, createdAt: now, updatedAt: now };
      await dashboards.updateOne({ _id: mark.reportDashboardId }, { $setOnInsert: dashboard }, { upsert: true });
      await seeds.updateOne({ _id: productId }, { $set: { 'timeInStatus.seededAt': now } });
    }
  },
};
