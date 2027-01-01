import type { InternalText, InternalTextSource } from '../../../privacy/application/ports/person-data.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { Escalation } from '../../domain/escalation.js';
import type { EscalationRepository } from '../../domain/escalation.repository.js';

function textsIn(escalation: Escalation): InternalText[] {
  const { reason, summary, openedAt, legs, informationRequests, notes, closure } = escalation.toSnapshot();
  const written: Array<readonly [string | null, Date | null]> = [
    [reason, openedAt],
    [summary, openedAt],
    ...legs.map((leg) => [leg.reason, leg.startedAt] as const),
    ...informationRequests.flatMap((request) => [[request.question, request.askedAt] as const, [request.answer, request.answeredAt] as const]),
    ...notes.map((note) => [note.body, note.createdAt] as const),
    ...(closure === null ? [] : [[closure.text, closure.at] as const]),
  ];
  return written.flatMap(([text, writtenAt]) => (text === null || text === '' ? [] : [{ kind: 'ESCALATION' as const, label: null, writtenAt, text }]));
}

/**
 * Implements the privacy port `InternalTextSource` for the escalations (ADR-0191 §3), for the officer only. As in an erasure, the texts of an escalation are of the ticket it was
 * opened for: one the ticket was only linked to is of another case.
 */
export class EscalationsInternalTexts implements InternalTextSource {
  readonly context = 'escalations';

  constructor(private readonly escalations: Pick<EscalationRepository, 'findByTicket'>) {}

  async countOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const counts = new Map<string, number>();
    for (const ticketId of ticketIds) {
      const { length } = await this.textsOf(ticketId);
      if (length > 0) counts.set(ticketId, length);
    }
    return counts;
  }

  async textsOf(ticketId: string): Promise<readonly InternalText[]> {
    const id = canonicalUuid(ticketId);
    const found = await this.escalations.findByTicket(ticketId);
    return found
      .filter((escalation) => escalation.toSnapshot().tickets[0]?.ticketId === id)
      .flatMap(textsIn)
      .sort((a, b) => (a.writtenAt?.getTime() ?? 0) - (b.writtenAt?.getTime() ?? 0));
  }
}
