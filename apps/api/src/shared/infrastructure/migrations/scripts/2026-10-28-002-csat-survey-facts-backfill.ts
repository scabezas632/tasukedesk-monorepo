import type { Migration, MigrationContext, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names and shapes as they were when it was written. */
const SURVEYS = 'satisfaction_surveys';
const FACTS = 'csat_survey_facts';
const PAGE = 500;

interface SurveyRow {
  _id: unknown;
  tenantId?: unknown;
  version: number;
  productId: unknown;
  ticketId: unknown;
  resolutionCycle: number;
  assigneeId: unknown;
  ownerTeamId: unknown;
  scale: string;
  source: string;
  topicId?: unknown;
  sentAt: Date | null;
  rating: number | null;
  ratedAt: Date | null;
  reasonIds: unknown[];
}

/** Never the comment (`pii`), the contact or the captured reason texts: the projection holds ids, closed values and ratings only. */
const PROJECTION = {
  _id: 1,
  tenantId: 1,
  version: 1,
  productId: 1,
  ticketId: 1,
  resolutionCycle: 1,
  assigneeId: 1,
  ownerTeamId: 1,
  scale: 1,
  source: 1,
  topicId: 1,
  sentAt: 1,
  rating: 1,
  ratedAt: 1,
  reasonIds: 1,
} as const;

const NO_RATING = { rating: null, ratedAt: null, reasonIds: [], ratingVersion: 0 };

/**
 * ADR-0089 §1: seeds the CSAT projection of `analytics` (`csat_survey_facts`) from the surveys already sent: the only time the stored surveys are read.
 * Events written before the upgrade (schemaVersion 1) lack scale, source and topic; this copy is where the projection gets them.
 *
 * Idempotent and safe beside the live handler: the facts of a survey never change, so they are written again as they are (a topic only when the survey
 * stored one, so a row's topic is never erased); the rating is written only over an older one (`ratingVersion` below the survey's version), so a
 * rating the handler projected after this copy was read is never replaced. Unsent surveys are not facts; a survey without a tenant is left out.
 */
export const csatSurveyFactsBackfill = {
  id: '2026-10-28-002-csat-survey-facts-backfill',
  target: 'organization' as const,
  async up(db: MigrationDb, _context?: MigrationContext, page = PAGE): Promise<void> {
    const surveys = db.collection<SurveyRow>(SURVEYS);
    const facts = db.collection(FACTS);
    let after: unknown;
    for (;;) {
      const filter = { sentAt: { $ne: null }, tenantId: { $exists: true }, ...(after === undefined ? {} : { _id: { $gt: after } }) };
      const rows = await surveys.find(filter as never, { projection: PROJECTION, sort: { _id: 1 }, limit: page }).toArray();
      if (rows.length === 0) return;
      const upserts = rows.map((row) => {
        const set: Record<string, unknown> = {
          tenantId: row.tenantId,
          productId: row.productId,
          ticketId: row.ticketId,
          resolutionCycle: row.resolutionCycle,
          sentAt: row.sentAt,
          scale: row.scale,
          source: row.source,
          assigneeId: row.assigneeId ?? null,
          ownerTeamId: row.ownerTeamId,
        };
        const onInsert: Record<string, unknown> = { ...NO_RATING };
        if (row.topicId === undefined || row.topicId === null) onInsert['topicId'] = null;
        else set['topicId'] = row.topicId;
        return { updateOne: { filter: { _id: row._id }, update: { $set: set, $setOnInsert: onInsert }, upsert: true } };
      });
      await facts.bulkWrite(upserts, { ordered: false });
      const ratings = rows.flatMap((row) =>
        row.rating === null || row.ratedAt === null
          ? []
          : [
              {
                updateOne: {
                  filter: { _id: row._id, ratingVersion: { $lt: row.version } },
                  update: { $set: { rating: row.rating, ratedAt: row.ratedAt, reasonIds: row.reasonIds, ratingVersion: row.version } },
                },
              },
            ],
      );
      if (ratings.length > 0) await facts.bulkWrite(ratings, { ordered: false });
      if (rows.length < page) return;
      after = rows[rows.length - 1]?._id;
    }
  },
} satisfies Migration;
