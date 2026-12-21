import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { EscalationRepository } from '../domain/escalation.repository.js';
import type { EscalationFirstTicketReader } from './ports/escalation-first-ticket-facts.js';
import type { EscalationOrderCopies } from './ports/escalation-order-copies.js';
import type { EscalationTicketPriority } from './ports/escalation-ticket-digests.js';

/** The rank of a priority in the ticket lists, URGENT first (the same ranks ticketing sorts by). */
const PRIORITY_RANK: Readonly<Record<EscalationTicketPriority, number>> = Object.freeze({ URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 });

/** How many escalations of a ticket one page of the walk reads. */
const WALK_PAGE = 100;

export interface RefreshEscalationQueueOrderDeps {
  readonly escalations: EscalationRepository;
  readonly copies: EscalationOrderCopies;
  readonly tickets: EscalationFirstTicketReader;
}

/**
 * ADR-0161 §9: keeps the copy of the first ticket (its priority rank and subject) that the lists sort by. ONE refresh for every trigger: it reads the ticket's
 * facts NOW (never the event's, so a late or repeated event writes nothing older) and writes them with one conditional update, which the store only applies when
 * the ticket is the first one of the escalation and the copy is absent, of another ticket or of an older version. Never changes the escalation itself.
 */
export class RefreshEscalationQueueOrder {
  constructor(private readonly deps: RefreshEscalationQueueOrderDeps) {}

  /** A priority or subject change of a ticket: every escalation whose FIRST ticket it is, open or closed, page by page. */
  async forTicket(ticketId: string): Promise<{ refreshed: number }> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return { refreshed: 0 };
    const facts = await this.deps.tickets.factsOf(id);
    if (facts === undefined) return { refreshed: 0 };
    let refreshed = 0;
    let after: string | undefined;
    for (;;) {
      const page = await this.deps.copies.idsWithFirstTicket(id, WALK_PAGE, after);
      for (const escalationId of page) {
        if (await this.write(escalationId, id, facts)) refreshed += 1;
      }
      const last = page.at(-1);
      if (page.length < WALK_PAGE || last === undefined) return { refreshed };
      after = last;
    }
  }

  /** An escalation that opened or whose tickets changed: the copy of the ticket that is its first one now. */
  async forEscalation(escalationId: string): Promise<{ refreshed: number }> {
    const id = canonicalUuid(escalationId);
    if (id === undefined) return { refreshed: 0 };
    const found = await this.deps.escalations.findById(id);
    const escalation = found.isSome() ? found.unwrap() : undefined;
    const first = escalation?.toSnapshot().tickets[0]?.ticketId;
    if (first === undefined) return { refreshed: 0 };
    const facts = await this.deps.tickets.factsOf(first);
    if (facts === undefined) return { refreshed: 0 };
    return { refreshed: (await this.write(id, first, facts)) ? 1 : 0 };
  }

  private write(escalationId: string, ticketId: string, facts: NonNullable<Awaited<ReturnType<EscalationFirstTicketReader['factsOf']>>>): Promise<boolean> {
    return this.deps.copies.writeFirstTicket(escalationId, { ticketId, version: facts.version, priorityRank: PRIORITY_RANK[facts.priority], subject: facts.subject });
  }
}
