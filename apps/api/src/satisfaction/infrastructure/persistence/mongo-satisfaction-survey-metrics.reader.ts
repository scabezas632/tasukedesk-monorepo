import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { SatisfactionSurveyMetricsReader, SatisfactionSurveyMetricsRow } from '../../application/ports/satisfaction-survey-metrics.reader.js';
import type { SatisfactionScale as SatisfactionScaleType } from '../../../shared/kernel/satisfaction-scale.js';
import type { SatisfactionSurveyDoc } from './satisfaction-survey.schema.js';

const toRow = (doc: SatisfactionSurveyDoc): SatisfactionSurveyMetricsRow => ({
  productId: fromBinary(doc.productId),
  scale: doc.scale as SatisfactionScaleType,
  rating: doc.rating,
  sentAt: doc.sentAt === null ? null : new Date(doc.sentAt),
  ratedAt: doc.ratedAt === null ? null : new Date(doc.ratedAt),
  reasonIds: doc.reasonIds.map(fromBinary),
  reasons: doc.reasons.map((r) => ({ id: fromBinary(r.id), text: r.text })),
});

export class MongoSatisfactionSurveyMetricsReader implements SatisfactionSurveyMetricsReader {
  constructor(private readonly surveys: TenantScopedCollection<SatisfactionSurveyDoc>) {}

  async listRowsForProduct(productId: string): Promise<readonly SatisfactionSurveyMetricsRow[]> {
    const docs = await this.surveys.find(
      { productId: toBinary(productId) },
      {
        projection: { productId: 1, scale: 1, rating: 1, sentAt: 1, ratedAt: 1, reasonIds: 1, reasons: 1 },
      },
    );
    return docs.map(toRow);
  }
}
