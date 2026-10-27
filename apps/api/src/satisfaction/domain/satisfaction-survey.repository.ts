import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { SatisfactionSurvey } from './satisfaction-survey.js';

export interface SatisfactionSurveyRepository {
  findById(id: string): Promise<Option<SatisfactionSurvey>>;
  findByTicketAndCycle(ticketId: string, resolutionCycle: number): Promise<Option<SatisfactionSurvey>>;
  /** ADR-0086 §4: surveys whose notice left (`sentAt` set) for this contact and product since `since`. */
  countSentToContactSince(productId: string, contactId: string, since: Date): Promise<number>;
  save(survey: SatisfactionSurvey): Promise<Result<void, ConcurrencyError>>;
}
