import type { DisclosedSurvey, PersonDataSource } from '../../../privacy/application/ports/person-data.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ratingValuesOf, SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import type { SatisfactionSurveyDoc } from './satisfaction-survey.schema.js';

/** Against the best of its scale, which reads the same in any language: thumbs are `0/1` and `1/1`. */
const ratingOf = (scale: string, rating: number): string => `${rating}/${Math.max(...ratingValuesOf(scale as SatisfactionScale))}`;

/**
 * ADR-0191 §3: the surveys they got. One that never left told them nothing and holds no answer. No index leads with the contact: this walks the surveys of the organization,
 * as the erasure does, which an officer asks for a few times for each person.
 */
export class SatisfactionPersonDataSource implements PersonDataSource<'satisfaction'> {
  readonly context = 'satisfaction';

  constructor(private readonly surveys: TenantScopedCollection<SatisfactionSurveyDoc>) {}

  async read(contactIds: readonly string[]): Promise<readonly DisclosedSurvey[]> {
    const docs = await this.surveys.driver.find(
      { contactId: { $in: contactIds.map(toBinary) }, sentAt: { $ne: null } },
      { projection: { ticketId: 1, scale: 1, sentAt: 1, ratedAt: 1, rating: 1, 'reasons.text': 1, 'pii.comment': 1 }, sort: { sentAt: 1 } },
    );
    return docs.map(({ ticketId, scale, sentAt, ratedAt, rating, reasons, pii }) => ({
      ticketId: fromBinary(ticketId),
      sentAt: sentAt!,
      answeredAt: ratedAt ?? null,
      rating: typeof rating === 'number' ? ratingOf(scale, rating) : null,
      reasons: (reasons ?? []).map(({ text }) => text),
      comment: pii?.comment ?? null,
    }));
  }
}
