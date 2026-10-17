import type { ListTickets } from '../../ticketing/application/list-tickets.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { HelpDeskTickets } from '../application/ports/help-desk-tickets.js';

/** The categories a ticket with an open escalation can be in: never `SOLVED` (golden rule 6), so never `CLOSED` either. */
const OPEN_CATEGORIES = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD'] as const;
const PAGE = 100;
/** A bound on what one agent can have assigned in those categories: far above a real workload, so a runaway list never loads without end (the 20 pages per category of before, for all four). */
const MAX_PAGES = 80;

/**
 * `HelpDeskTickets` through ticketing's own query (`ListTickets`, `assignee=me` in any of the open categories: one list, the categories OR-ed), with the agent as the
 * actor: ticketing decides what they see. Only the ids are kept. A refusal (an agent with no ticket scope) is no ticket.
 */
export class ListTicketsHelpDeskTickets implements HelpDeskTickets {
  constructor(private readonly tickets: Pick<ListTickets, 'execute'>) {}

  async openAssignedTo(actor: Extract<ActorRef, { type: 'AGENT' }>): Promise<readonly string[]> {
    const ids = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const listed = await this.tickets.execute({ actor, assignees: ['me'], statusCategories: [...OPEN_CATEGORIES], limit: PAGE, ...(cursor === undefined ? {} : { cursor }) });
      if (listed.isErr()) break;
      for (const row of listed.unwrap().items) ids.add(row.id);
      if (listed.unwrap().nextCursor === null) break;
      cursor = listed.unwrap().nextCursor ?? undefined;
    }
    return [...ids];
  }
}
