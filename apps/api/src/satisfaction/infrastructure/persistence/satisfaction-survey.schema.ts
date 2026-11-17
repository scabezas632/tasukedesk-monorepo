import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';

export interface SatisfactionSurveyReasonDoc {
  id: Binary;
  text: string;
}

export interface SatisfactionSurveyDoc extends VersionedDoc {
  tenantId: Binary;
  ticketId: Binary;
  productId: Binary;
  contactId: Binary;
  resolutionCycle: number;
  source: string;
  scale: string;
  assigneeId: Binary | null;
  ownerTeamId: Binary;
  /** Absent on surveys stored before ADR-0089: read as no topic. */
  topicId?: Binary | null;
  /** ADR-0116 §15: absent on surveys stored before groups: read as no group and no alias. */
  groupId?: Binary | null;
  aliasId?: Binary | null;
  sentAt: Date | null;
  expiresAt: Date | null;
  rating: number | null;
  reasonIds: Binary[];
  reasons: SatisfactionSurveyReasonDoc[];
  ratedAt: Date | null;
  pii: { comment: string | null };
}

const ReasonSchema = new Schema<SatisfactionSurveyReasonDoc>({ id: { type: Buffer, required: true }, text: { type: String, required: true } }, { _id: false });

export const SatisfactionSurveySchema = new Schema<SatisfactionSurveyDoc>(
  {
    _id: { type: Buffer, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true, default: 0 },
    ticketId: { type: Buffer, required: true },
    productId: { type: Buffer, required: true },
    contactId: { type: Buffer, required: true },
    resolutionCycle: { type: Number, required: true },
    source: { type: String, required: true },
    scale: { type: String, required: true },
    assigneeId: { type: Buffer, required: false, default: null },
    ownerTeamId: { type: Buffer, required: true },
    topicId: { type: Buffer, required: false, default: null },
    groupId: { type: Buffer, required: false, default: null },
    aliasId: { type: Buffer, required: false, default: null },
    sentAt: { type: Date, required: false, default: null },
    expiresAt: { type: Date, required: false, default: null },
    rating: { type: Number, required: false, default: null },
    reasonIds: { type: [Buffer], required: true, default: [] },
    reasons: { type: [ReasonSchema], required: true, default: [] },
    ratedAt: { type: Date, required: false, default: null },
    pii: { comment: { type: String, required: false, default: null } },
  },
  { collection: 'satisfaction_surveys' },
);

SatisfactionSurveySchema.index({ tenantId: 1, ticketId: 1, resolutionCycle: 1 }, { unique: true });
// The sent cohort of a product in a period (CSAT metrics, ADR-0086 §7).
SatisfactionSurveySchema.index({ tenantId: 1, productId: 1, sentAt: 1 });
