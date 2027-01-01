import { describe, expect, it } from 'vitest';
import { FROZEN_AT, officer } from '../../../../test/support/frozen-data.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { GetTicket } from '../../../ticketing/application/get-ticket.js';
import { TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { TicketingLinearTicketAccess } from '../ticketing-linear-ticket-access.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: false, memberships: [], teamIds: [] };
type Answer = Awaited<ReturnType<GetTicket['execute']>>;

/** A failure of the ticket read that is no refusal: one a later change of `GetTicket` could add. */
class TicketStoreFailedError extends DomainError {
  readonly code = 'TICKET_STORE_FAILED';
  constructor() {
    super('The ticket store failed');
  }
}

const accessWith = (answer: () => Promise<Answer>) => new TicketingLinearTicketAccess({ execute: answer });
const viewOf = (overrides: Record<string, unknown>) => Promise.resolve(Ok({ viewer: 'AGENT', ...overrides }) as unknown as Answer);

/** Golden rule 9: who may see and ask for a ticket's Linear issue is decided by the ticketing context's own read (`GetTicket`). */
describe('TicketingLinearTicketAccess', () => {
  it('works the ticket for an agent whose view is not read-only, and only reads it for a read-only view (a VIEWER)', async () => {
    expect(await accessWith(() => viewOf({})).accessOf(agent, TICKET)).toBe('WORKS');
    expect(await accessWith(() => viewOf({ readOnlyAccess: true })).accessOf(agent, TICKET)).toBe('READS');
  });

  it('has no access to a ticket the agent may not see or that does not exist, nor for a customer', async () => {
    expect(await accessWith(() => Promise.resolve(Err(new TicketNotFoundError()))).accessOf(agent, TICKET)).toBe('NONE');
    expect(await accessWith(() => viewOf({})).accessOf({ type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' }, TICKET)).toBe('NONE');
  });

  it('reads the ticket a move opened this one from, only when the agent may read it (ADR-0095 §4)', async () => {
    const ORIGIN = '00000000-0000-7000-8000-0000000000c0';
    expect(await accessWith(() => viewOf({ productId: 'p1', origin: { kind: 'MOVE', number: 'IBU-1', ticketId: ORIGIN } })).readingOf(agent, TICKET)).toEqual({ level: 'WORKS', productId: 'p1', movedFromTicketId: ORIGIN });
    expect(await accessWith(() => viewOf({ readOnlyAccess: true, origin: { kind: 'MOVE', number: 'IBU-1', ticketId: null } })).readingOf(agent, TICKET)).toEqual({ level: 'READS', productId: null, movedFromTicketId: null });
    expect(await accessWith(() => viewOf({ productId: 'p1', origin: { kind: 'SPLIT', number: 'IBU-1', ticketId: ORIGIN } })).readingOf(agent, TICKET)).toEqual({ level: 'WORKS', productId: 'p1', movedFromTicketId: null });
    expect(await accessWith(() => viewOf({ productId: null })).readingOf(agent, TICKET)).toEqual({ level: 'WORKS', productId: null, movedFromTicketId: null });
    expect(await accessWith(() => Promise.resolve(Err(new TicketNotFoundError()))).readingOf(agent, TICKET)).toEqual({ level: 'NONE', productId: null, movedFromTicketId: null });
  });

  it('never turns a failure of the read into "not found": it propagates, as a 5xx', async () => {
    const outage = new Error('mongo is down');
    await expect(accessWith(() => Promise.reject(outage)).accessOf(agent, TICKET)).rejects.toBe(outage);
    await expect(accessWith(() => Promise.resolve(Err(new TicketStoreFailedError()) as unknown as Answer)).accessOf(agent, TICKET)).rejects.toBeInstanceOf(TicketStoreFailedError);
  });

  it('works no ticket whose data are frozen, not even for the privacy officer, and says so (ADR-0191 §5)', async () => {
    const answer = { level: 'READS', productId: 'p1', movedFromTicketId: null, frozen: true };

    expect(await accessWith(() => viewOf({ productId: 'p1', frozenAt: FROZEN_AT, contentWithheld: true })).readingOf(agent, TICKET)).toEqual(answer);
    expect(await accessWith(() => viewOf({ productId: 'p1', frozenAt: FROZEN_AT })).readingOf(officer(agent), TICKET)).toEqual(answer);
    expect(await accessWith(() => viewOf({ productId: 'p1', frozenAt: FROZEN_AT })).accessOf(officer(agent), TICKET)).toBe('READS');
  });
});
