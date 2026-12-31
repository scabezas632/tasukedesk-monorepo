import type { ErasureTarget, PersonalDataHolder } from '../../../privacy/application/ports/personal-data-holder.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ERASED_PERSON } from '../../../shared/kernel/erased-person.js';
import type { SatisfactionSurveyDoc } from './satisfaction-survey.schema.js';

const NOBODY = toBinary(ERASED_PERSON.id);

/** The surveys of the erased tickets and those the person got in any other that nobody left out. */
const reachOf = ({ contactIds, erased, kept }: ErasureTarget): Record<string, unknown> => ({
  $or: [{ ticketId: { $in: erased.map(toBinary) } }, { contactId: { $in: contactIds.map(toBinary) }, ticketId: { $nin: kept.map(toBinary) } }],
});
const UNFINISHED = { $or: [{ contactId: { $ne: NOBODY } }, { 'pii.comment': { $ne: null } }] };

/**
 * Implements the privacy port `PersonalDataHolder` for the satisfaction surveys (ADR-0191 §4): the comment and the person go, the rating stays. The link of one that was still open
 * ends then, so that no comment comes in behind.
 */
export class SatisfactionPersonalDataHolder implements PersonalDataHolder {
  readonly context = 'satisfaction';

  constructor(private readonly surveys: TenantScopedCollection<SatisfactionSurveyDoc>) {}

  async erase(target: ErasureTarget): Promise<void> {
    const reach = reachOf(target);
    await this.surveys.updateMany({ $and: [reach, { expiresAt: { $gt: target.at } }] }, { $set: { expiresAt: target.at } });
    await this.surveys.updateMany({ $and: [reach, UNFINISHED] }, { $set: { contactId: NOBODY, 'pii.comment': null }, $inc: { version: 1 } });
  }

  remaining(target: ErasureTarget): Promise<number> {
    return this.surveys.countDocuments({ $and: [reachOf(target), UNFINISHED] });
  }
}
