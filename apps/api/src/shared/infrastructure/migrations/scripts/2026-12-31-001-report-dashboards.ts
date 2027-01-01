import { UuidV7IdGenerator } from '../../uuid-v7-id-generator.js';
import { toBinary } from '../../persistence/uuid-binary.js';
import type { Binary } from '../../persistence/uuid-binary.js';
import type { Migration, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names and values as they were when it was written, never imported from code that may change (its spec compares them with it). */
const PRODUCTS = 'products';
const DASHBOARDS = 'report_dashboards';
const SEEDS = 'report_dashboard_seeds';
const INDEXES = [
  [DASHBOARDS, { tenantId: 1, productId: 1, _id: 1 }],
  ['escalations', { tenantId: 1, productId: 1, openedAt: 1 }],
  ['ticket_dependency_facts', { tenantId: 1, dependentProductId: 1, openedAt: 1 }],
] as const;

const BY_WEEK = [{ by: 'TIME', step: 'WEEK' }];
const CARDS = [
  { title: 'Tiempo de primera respuesta', measure: 'FIRST_RESPONSE_TIME', hours: 'ELAPSED', groupings: [], filters: [], shape: 'FIGURE', place: { x: 0, y: 0, w: 6, h: 6 } },
  { title: 'Tiempo de resolución', measure: 'RESOLUTION_TIME', hours: 'ELAPSED', groupings: [], filters: [], shape: 'FIGURE', place: { x: 6, y: 0, w: 6, h: 6 } },
  { title: 'SLA de primera respuesta', measure: 'FIRST_RESPONSE_SLA', hours: null, groupings: [], filters: [], shape: 'FIGURE', place: { x: 12, y: 0, w: 6, h: 6 } },
  { title: 'SLA de resolución', measure: 'RESOLUTION_SLA', hours: null, groupings: [], filters: [], shape: 'FIGURE', place: { x: 18, y: 0, w: 6, h: 6 } },
  { title: 'Tickets creados por semana', measure: 'TICKETS_CREATED', hours: null, groupings: BY_WEEK, filters: [], shape: 'BARS', place: { x: 0, y: 6, w: 16, h: 11 } },
  { title: 'Tickets abiertos', measure: 'TICKETS_OPEN', hours: null, groupings: [], filters: [], shape: 'FIGURE', place: { x: 16, y: 6, w: 8, h: 5 } },
  { title: 'Derivaciones por equipo', measure: 'ESCALATIONS_OPENED', hours: null, groupings: [{ by: 'TEAM' }], filters: [], shape: 'BARS', place: { x: 16, y: 11, w: 8, h: 6 } },
  { title: 'Tickets resueltos por semana', measure: 'TICKETS_RESOLVED', hours: null, groupings: BY_WEEK, filters: [], shape: 'BARS', place: { x: 0, y: 17, w: 12, h: 10 } },
  { title: 'Tickets creados por tema', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'TOPIC' }], filters: [], shape: 'BARS', place: { x: 12, y: 17, w: 12, h: 10 } },
] as const;

interface ProductRow {
  _id: Binary;
  tenantId: Binary;
}
interface SeedRow extends ProductRow {
  reportDashboardId: Binary;
  seededAt: Date | null;
}

/**
 * ADR-0192 §7: every product that exists gets the dashboard «General», for its supervisors and admins (a new product gets it from the handler of its creation,
 * `SeedInitialReportDashboard`). The product is marked in `report_dashboard_seeds` (`_id` = the product), and the mark outlives the dashboard: a product marked is
 * never seeded again, so a rerun adds nothing and a dashboard somebody deleted never comes back. The mark is written first, with the id of the dashboard to write
 * and no `seededAt`, so a run that dies half way leaves a mark the next run finishes with the same dashboard. No event is recorded, as for every migration.
 *
 * It also builds, on EVERY location of the organizations' data, the indexes the reports read by; the schemas declare them too, with the same names. It only adds: no
 * stored document changes. A product a process of the previous release creates while it drains may be left without «General», which its admins can create by hand.
 */
export const reportDashboards: Migration = {
  id: '2026-12-31-001-report-dashboards',
  target: 'organization',
  async up(db: MigrationDb): Promise<void> {
    for (const [name, key] of INDEXES) await db.collection(name).createIndex(key);
    const seeds = db.collection<SeedRow>(SEEDS);
    const dashboards = db.collection<ProductRow>(DASHBOARDS);
    const ids = new UuidV7IdGenerator();
    for await (const { _id: productId, tenantId } of db.collection<ProductRow>(PRODUCTS).find({}, { projection: { _id: 1, tenantId: 1 } })) {
      const now = new Date();
      await seeds.updateOne({ _id: productId }, { $setOnInsert: { tenantId, reportDashboardId: toBinary(ids.next()), seededAt: null } }, { upsert: true });
      const seed = await seeds.findOne({ _id: productId });
      if (seed === null || seed.seededAt !== null) continue;
      const cards = CARDS.map((card) => ({ id: toBinary(ids.next()), ...card }));
      const general = { version: 1, tenantId, productId, name: 'General', periodDays: 30, minimumRole: 'SUPERVISOR', cards, createdAt: now, updatedAt: now };
      await dashboards.updateOne({ _id: seed.reportDashboardId }, { $setOnInsert: general }, { upsert: true });
      await seeds.updateOne({ _id: productId }, { $set: { seededAt: now } });
    }
  },
};
