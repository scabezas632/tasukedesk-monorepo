import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { SatisfactionSurvey } from '../../src/satisfaction/domain/satisfaction-survey.js';
import type { SatisfactionSurveyRepository } from '../../src/satisfaction/domain/satisfaction-survey.repository.js';

export class InMemorySatisfactionSurveyRepository implements SatisfactionSurveyRepository {
  private readonly byId = new Map<string, SatisfactionSurvey>();
  private readonly byTicketCycle = new Map<string, string>();

  findById(id: string): Promise<Option<SatisfactionSurvey>> {
    const found = this.byId.get(id);
    return Promise.resolve(found === undefined ? None : Some(SatisfactionSurvey.fromSnapshot(found.toSnapshot())));
  }

  findByTicketAndCycle(ticketId: string, resolutionCycle: number): Promise<Option<SatisfactionSurvey>> {
    const id = this.byTicketCycle.get(`${ticketId}:${resolutionCycle}`);
    return id === undefined ? Promise.resolve(None) : this.findById(id);
  }

  countSentToContactSince(productId: string, contactId: string, since: Date): Promise<number> {
    let count = 0;
    for (const survey of this.byId.values()) {
      const s = survey.toSnapshot();
      if (s.productId !== productId || s.contactId !== contactId || s.sentAt === null || s.sentAt < since) continue;
      count += 1;
    }
    return Promise.resolve(count);
  }

  save(survey: SatisfactionSurvey): Promise<Result<void, ConcurrencyError>> {
    const s = survey.toSnapshot();
    const key = `${s.ticketId}:${s.resolutionCycle}`;
    const existing = this.byTicketCycle.get(key);
    if (existing !== undefined && existing !== s.id) return Promise.resolve(Err(new ConcurrencyError('SatisfactionSurvey', s.id)));
    this.byId.set(s.id, SatisfactionSurvey.fromSnapshot(s));
    this.byTicketCycle.set(key, s.id);
    survey.acknowledgeEvents(survey.peekEvents());
    return Promise.resolve(Ok(undefined));
  }
}
