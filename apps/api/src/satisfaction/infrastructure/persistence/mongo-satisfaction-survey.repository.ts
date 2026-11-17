import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { SatisfactionScale as SatisfactionScaleType } from '../../../shared/kernel/satisfaction-scale.js';
import { SatisfactionSurvey } from '../../domain/satisfaction-survey.js';
import type { SatisfactionSurveyRepository } from '../../domain/satisfaction-survey.repository.js';
import type { SatisfactionSurveyDoc } from './satisfaction-survey.schema.js';

const AGGREGATE_TYPE = 'SatisfactionSurvey';

const toAggregate = (doc: SatisfactionSurveyDoc): SatisfactionSurvey =>
  SatisfactionSurvey.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    ticketId: fromBinary(doc.ticketId),
    productId: fromBinary(doc.productId),
    contactId: fromBinary(doc.contactId),
    resolutionCycle: doc.resolutionCycle,
    source: doc.source as 'EMAIL' | 'WEB' | 'API',
    scale: doc.scale as SatisfactionScaleType,
    assigneeId: doc.assigneeId === null ? null : fromBinary(doc.assigneeId),
    ownerTeamId: fromBinary(doc.ownerTeamId),
    topicId: doc.topicId === null || doc.topicId === undefined ? null : fromBinary(doc.topicId),
    groupId: doc.groupId === null || doc.groupId === undefined ? null : fromBinary(doc.groupId),
    aliasId: doc.aliasId === null || doc.aliasId === undefined ? null : fromBinary(doc.aliasId),
    sentAt: doc.sentAt === null ? null : new Date(doc.sentAt),
    expiresAt: doc.expiresAt === null ? null : new Date(doc.expiresAt),
    rating: doc.rating,
    reasonIds: doc.reasonIds.map(fromBinary),
    reasons: doc.reasons.map((r) => ({ id: fromBinary(r.id), text: r.text })),
    comment: doc.pii.comment,
    ratedAt: doc.ratedAt === null ? null : new Date(doc.ratedAt),
  });

const toDocument = (s: ReturnType<SatisfactionSurvey['toSnapshot']>) => ({
  _id: toBinary(s.id),
  ticketId: toBinary(s.ticketId),
  productId: toBinary(s.productId),
  contactId: toBinary(s.contactId),
  resolutionCycle: s.resolutionCycle,
  source: s.source,
  scale: s.scale,
  assigneeId: s.assigneeId === null ? null : toBinary(s.assigneeId),
  ownerTeamId: toBinary(s.ownerTeamId),
  topicId: s.topicId === null ? null : toBinary(s.topicId),
  groupId: s.groupId === null ? null : toBinary(s.groupId),
  aliasId: s.aliasId === null ? null : toBinary(s.aliasId),
  sentAt: s.sentAt,
  expiresAt: s.expiresAt,
  rating: s.rating,
  reasonIds: s.reasonIds.map(toBinary),
  reasons: s.reasons.map((r) => ({ id: toBinary(r.id), text: r.text })),
  ratedAt: s.ratedAt,
  pii: { comment: s.comment },
});

export class MongoSatisfactionSurveyRepository implements SatisfactionSurveyRepository {
  constructor(
    private readonly surveys: TenantScopedCollection<SatisfactionSurveyDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<SatisfactionSurvey>> {
    // Outbox consumers project a rating from this read (ADR-0086 §8): it must see every write the primary acknowledged.
    const doc = await this.surveys.findOne({ _id: toBinary(id) }, { readPreference: 'primary' });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByTicketAndCycle(ticketId: string, resolutionCycle: number): Promise<Option<SatisfactionSurvey>> {
    const doc = await this.surveys.findOne({ ticketId: toBinary(ticketId), resolutionCycle });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async countSentToContactSince(productId: string, contactId: string, since: Date): Promise<number> {
    return this.surveys.countDocuments({ productId: toBinary(productId), contactId: toBinary(contactId), sentAt: { $gte: since } });
  }

  async save(survey: SatisfactionSurvey): Promise<Result<void, ConcurrencyError>> {
    const s = survey.toSnapshot();
    try {
      return await this.writer.saveAggregate(this.surveys, survey, {
        aggregateType: AGGREGATE_TYPE,
        document: toDocument(s),
      });
    } catch (error) {
      if (isDuplicateKeyOn(error, 'tenantId', 'ticketId', 'resolutionCycle')) return Err(new ConcurrencyError(AGGREGATE_TYPE, s.id));
      throw error;
    }
  }
}
