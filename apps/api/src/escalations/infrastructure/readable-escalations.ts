import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { ReadableEscalations } from '../../ticketing/application/ports/readable-escalations.js';
import type { EscalationPolicy } from '../application/escalation.policy.js';
import type { EscalationRepository } from '../domain/escalation.repository.js';

/**
 * Implements what ticketing asks to show a ticket's history (ADR-0067 §4): of the escalations the history names, those the caller may read, by the same rule as
 * the escalations of a ticket (`EscalationPolicy.canRead`: the help desk that escalated, the team of the current leg, the SUPERVISORs of the product). Each one
 * is loaded by id, so an escalation the ticket was unlinked from keeps its rule; one that does not exist is never readable. A history names a handful.
 */
export class ReadableEscalationsOfTicket implements ReadableEscalations {
  constructor(
    private readonly escalations: Pick<EscalationRepository, 'findById'>,
    private readonly policy: EscalationPolicy,
  ) {}

  async readableOf(actor: ActorRef, escalationIds: readonly string[]): Promise<readonly string[]> {
    const readable: string[] = [];
    for (const id of new Set(escalationIds)) {
      const found = await this.escalations.findById(id);
      if (found.isNone()) continue;
      const { productId, ownerTeamId, teamId, takerId } = found.unwrap();
      if (this.policy.canRead(actor, { productId, ownerTeamId, teamId, takerId })) readable.push(id);
    }
    return readable;
  }
}
