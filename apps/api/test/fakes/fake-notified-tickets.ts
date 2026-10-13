import type { NotifiedTicket, NotifiedTicketDirectory } from '../../src/notifications/application/ports/notified-ticket.directory.js';
import { hasAtLeast, roleIn } from '../../src/shared/kernel/actor-ref.js';
import type { ActorRef } from '../../src/shared/kernel/actor-ref.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';

interface StoredTicket extends NotifiedTicket {
  readonly ownerTeamId: string | null;
}

/**
 * What the notifications context asks of ticketing, in memory: a ticket by id, and which tickets an agent may still see, by the rule of `TicketAccessPolicy.viewerOf`
 * (a role in the product and the owner team, or SUPERVISOR and above). The real adapter's contract test checks the same rule against the policy.
 */
export class FakeNotifiedTickets implements NotifiedTicketDirectory {
  private readonly tickets = new Map<string, StoredTicket>();

  add(ticket: StoredTicket): void {
    this.tickets.set(ticket.id, ticket);
  }

  find(ticketId: string): Promise<Option<NotifiedTicket>> {
    const ticket = this.tickets.get(ticketId);
    if (ticket === undefined) return Promise.resolve(None);
    return Promise.resolve(Some({ id: ticket.id, number: ticket.number, productId: ticket.productId, assigneeId: ticket.assigneeId }));
  }

  visibleTo(actor: Extract<ActorRef, { type: 'AGENT' }>, ticketIds: readonly string[]): Promise<ReadonlySet<string>> {
    const visible = ticketIds.filter((id) => {
      const ticket = this.tickets.get(id);
      if (ticket === undefined || ticket.productId === null || ticket.ownerTeamId === null) return false;
      const role = roleIn(actor, ticket.productId);
      return role.isSome() && (hasAtLeast(role.unwrap(), 'SUPERVISOR') || actor.teamIds.includes(ticket.ownerTeamId));
    });
    return Promise.resolve(new Set(visible));
  }
}
