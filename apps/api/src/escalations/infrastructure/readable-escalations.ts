import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { ReadableEscalations } from '../../ticketing/application/ports/readable-escalations.js';
import type { EscalationPolicy } from '../application/escalation.policy.js';
import type { EscalationRepository } from '../domain/escalation.repository.js';

/**
 * Implements what ticketing asks to show a ticket's history (ADR-0067 §4): of the escalations the history names, those the caller may read, by the same rule as
 * the escalations of a ticket (`EscalationPolicy.canRead`: the help desk that escalated, the team of the current leg, the SUPERVISORs of the product). Each one
 * is loaded by id, all at once, so an escalation the ticket was unlinked from keeps its rule; one that does not exist is never readable. A history names a handful.
 */
export class ReadableEscalationsOfTicket implements ReadableEscalations {
  constructor(
    private readonly escalations: Pick<EscalationRepository, 'findById'>,
    private readonly policy: EscalationPolicy,
  ) {}

  async readableOf(actor: ActorRef, escalationIds: readonly string[]): Promise<readonly string[]> {
    const ids = [...new Set(escalationIds)];
    const found = await Promise.all(ids.map((id) => this.escalations.findById(id)));
    return ids.filter((_, index) => {
      const escalation = found[index];
      if (escalation === undefined || escalation.isNone()) return false;
      const { productId, ownerTeamId, teamId, holderId } = escalation.unwrap();
      return this.policy.canRead(actor, { productId, ownerTeamId, teamId, takerId: holderId });
    });
  }
}
