import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const CSAT_SURVEY_FACTS_COLLECTION = 'csat_survey_facts';

/** One survey of the CSAT projection (ADR-0089 §1): ids, closed values, the last rating and instants only. Never a comment, reason text or address. */
export interface CsatSurveyFactDoc {
  /** The survey id. */
  _id: Binary;
  tenantId: Binary;
  productId: Binary;
  ticketId: Binary;
  resolutionCycle: number;
  /** Null until the sending is known (a rating may arrive first). */
  sentAt: Date | null;
  /** Null while no event that carries it arrived (schemaVersion 1). */
  scale: string | null;
  source: string | null;
  assigneeId: Binary | null;
  ownerTeamId: Binary | null;
  topicId: Binary | null;
  /** ADR-0116 §15: absent on rows stored before groups (read as null). */
  groupId?: Binary | null;
  aliasId?: Binary | null;
  rating: number | null;
  ratedAt: Date | null;
  reasonIds: Binary[];
  /** The survey version of the stored rating (0: none): an older rating never replaces it. */
  ratingVersion: number;
}

export const CsatSurveyFactSchema = new Schema<CsatSurveyFactDoc>(
  {
    _id: { type: Buffer, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Buffer, required: true },
    ticketId: { type: Buffer, required: true },
    resolutionCycle: { type: Number, required: true },
    sentAt: { type: Date, default: null },
    scale: { type: String, default: null },
    source: { type: String, default: null },
    assigneeId: { type: Buffer, default: null },
    ownerTeamId: { type: Buffer, default: null },
    topicId: { type: Buffer, default: null },
    groupId: { type: Buffer, default: null },
    aliasId: { type: Buffer, default: null },
    rating: { type: Number, default: null },
    ratedAt: { type: Date, default: null },
    reasonIds: { type: [Buffer], default: [] },
    ratingVersion: { type: Number, required: true, default: 0 },
  },
  { collection: CSAT_SURVEY_FACTS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);

// One row per survey, which is one resolution cycle of a ticket (ADR-0089 §1).
CsatSurveyFactSchema.index({ tenantId: 1, ticketId: 1, resolutionCycle: 1 }, { unique: true });
// The sent cohort of a product in a period (ADR-0086 §7).
CsatSurveyFactSchema.index({ tenantId: 1, productId: 1, sentAt: 1 });
