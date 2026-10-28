import type { Migration, MigrationContext, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names as they were when it was written. */
const SURVEYS = 'satisfaction_surveys';
const TICKETS = 'tickets';
const PAGE = 500;

interface SurveyRow {
  _id: unknown;
  ticketId: unknown;
}

interface TicketRow {
  _id: unknown;
  tenantId: unknown;
}

/**
 * ADR-0086: `tenantId` became required on satisfaction survey documents so tenant-scoped persistence can find them. Surveys stored in the brief window
 * before that field was stamped could lack it; they are backfilled from their ticket's tenant. Idempotent: only rows with no `tenantId` are updated.
 */
export const satisfactionSurveyTenantId: Migration = {
  id: '2026-10-28-001-satisfaction-survey-tenant-id',
  target: 'organization',
  async up(db: MigrationDb, context?: MigrationContext, page = PAGE): Promise<void> {
    const surveys = db.collection<SurveyRow>(SURVEYS);
    const tickets = db.collection<TicketRow>(TICKETS);
    const fallbackTenantId = context?.tenantIds.length === 1 ? context.tenantIds[0] : undefined;
    for (;;) {
      const rows = await surveys.find({ tenantId: { $exists: false } }, { projection: { _id: 1, ticketId: 1 }, sort: { _id: 1 }, limit: page }).toArray();
      if (rows.length === 0) return;
      const ticketIds = rows.map((row) => row.ticketId);
      const owners = await tickets
        .find({ _id: { $in: ticketIds } } as unknown as Parameters<typeof tickets.find>[0], { projection: { _id: 1, tenantId: 1 } })
        .toArray();
      const tenantOf = new Map(owners.map((ticket) => [String(ticket._id), ticket.tenantId]));
      const writes = rows.flatMap((row) => {
        const tenantId = tenantOf.get(String(row.ticketId)) ?? fallbackTenantId;
        if (tenantId === undefined) return [];
        return [{ updateOne: { filter: { _id: row._id, tenantId: { $exists: false } }, update: { $set: { tenantId } } } }];
      });
      if (writes.length > 0) await surveys.bulkWrite(writes);
      if (rows.length < page) return;
    }
  },
};
