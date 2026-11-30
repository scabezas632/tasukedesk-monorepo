import { describe, expect, it } from 'vitest';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { Ticket } from '../../../ticketing/domain/ticket.js';
import type { TicketState } from '../../../ticketing/domain/ticket-vocabulary.js';
import { TicketingLinearTicketStatuses } from '../ticketing-linear-ticket-statuses.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const SOLVED = '00000000-0000-7000-8000-0000000000b2';
const OPEN = '00000000-0000-7000-8000-0000000000b1';

/** The adapter reads only a ticket's id, product and state: a stand-in with those three, as the store would load it. */
const storeWith = (ticket: { readonly productId: string | null; readonly ticketState: TicketState } | undefined) => ({
  findById: (id: string): Promise<Option<Ticket>> => Promise.resolve(ticket === undefined || id !== TICKET ? None : Some({ id: TICKET, ...ticket } as unknown as Ticket)),
});

/** ADR-0124 §6: what a push to Linear reads of a ticket: its product and the status of its workflow it is in now, `null` out of the workflow. */
describe('TicketingLinearTicketStatuses', () => {
  it('reads a product ticket as its product and the status it is in', async () => {
    const statuses = new TicketingLinearTicketStatuses(storeWith({ productId: PRODUCT, ticketState: { type: 'PRODUCT', statusId: SOLVED, statusCategory: StatusCategory.SOLVED, workflowVersion: 3 } }));

    expect((await statuses.statusOf(TICKET)).unwrap()).toEqual({ ticketId: TICKET, productId: PRODUCT, statusId: SOLVED });
  });

  it('reads a ticket in triage with no product and no status', async () => {
    const statuses = new TicketingLinearTicketStatuses(storeWith({ productId: null, ticketState: { type: 'PENDING_TRIAGE' } }));

    expect((await statuses.statusOf(TICKET)).unwrap()).toEqual({ ticketId: TICKET, productId: null, statusId: null });
  });

  it('reads a discarded ticket of a product with no status, never the stale status it had before', async () => {
    const statuses = new TicketingLinearTicketStatuses(
      storeWith({
        productId: PRODUCT,
        ticketState: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-11-29T12:00:00.000Z'), previous: { statusId: OPEN, statusCategory: StatusCategory.OPEN, workflowVersion: 3 } },
      }),
    );

    expect((await statuses.statusOf(TICKET)).unwrap()).toEqual({ ticketId: TICKET, productId: PRODUCT, statusId: null });
  });

  it('answers None for a ticket the store does not have', async () => {
    expect((await new TicketingLinearTicketStatuses(storeWith(undefined)).statusOf(TICKET)).isNone()).toBe(true);
  });
});
