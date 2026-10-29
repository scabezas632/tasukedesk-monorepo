import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { FollowContactCompanyByDomain, FollowContactCompanyByDomainCommand } from '../../../application/follow-contact-company-by-domain.js';
import { TicketCompanyDomainHandler } from '../ticket-company-domain.handler.js';

const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const COMPANY = '00000000-0000-7000-8000-0000000000d1';
const ID = '00000000-0000-7000-8000-0000000000e1';

const envelope = (payload: Record<string, unknown>, schemaVersion = 2): EventEnvelope => ({
  id: ID, type: 'contacts.contact-company-changed', schemaVersion, occurredAt: new Date('2026-10-29T09:00:00.000Z'), aggregateType: 'Contact', aggregateId: CONTACT,
  aggregateVersion: 2, tenantId: TEST_TENANT_ID, productId: null, actor: { type: 'SYSTEM', id: 'company-domain' }, correlationId: 'corr', causationId: 'cause', payload,
});

/** ADR-0092 §2: ticketing's reaction to a contact linked by domain; the handler only translates the event into a command of the system. */
describe('TicketCompanyDomainHandler', () => {
  type Outcome = Result<{ changed: number }, ConcurrencyError>;
  const make = (outcome: Outcome = Ok({ changed: 1 })) => {
    const calls: FollowContactCompanyByDomainCommand[] = [];
    const follow = { execute: (command: FollowContactCompanyByDomainCommand) => { calls.push(command); return Promise.resolve(outcome); } } as unknown as FollowContactCompanyByDomain;
    return { calls, handler: new TicketCompanyDomainHandler(follow) };
  };

  it('listens to the changes of a contact\'s company under a consumer name of its own', () => {
    const { handler } = make();
    expect(handler.eventTypes).toEqual(['contacts.contact-company-changed']);
    expect(handler.consumer).toBe('ticketing-company-domain-follow');
  });

  it('puts the company in the contact\'s tickets as the system of the tenant when the contact was linked by domain', async () => {
    const { handler, calls } = make();
    await handler.handle(envelope({ contactId: CONTACT, from: null, to: COMPANY, reason: 'DOMAIN_ADDED' }));
    expect(calls).toEqual([{ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'company-domain' }, contactId: CONTACT, companyId: COMPANY, correlationId: 'corr', causationId: ID }]);
  });

  it.each([
    ['a claim', { reason: 'COMPANY_CLAIM' }],
    ['a domain at resolution', { reason: 'EMAIL_DOMAIN' }],
    ['a link by an admin', { reason: 'CONTACT_LINK' }],
    ['a link made from a ticket', { reason: 'TICKET_LINK' }],
    ['a change without a reason (schemaVersion 1)', { reason: undefined }],
    ['an unlink', { reason: 'DOMAIN_ADDED', to: null }],
  ])('does nothing for %s: the contact route never touches the tickets (ADR-0060 §4)', async (_, change) => {
    const { handler, calls } = make();
    const payload: Record<string, unknown> = { contactId: CONTACT, from: null, to: COMPANY };
    for (const [key, value] of Object.entries(Object.assign({ reason: 'DOMAIN_ADDED' }, change) as Record<string, unknown>)) if (value !== undefined) payload[key] = value;
    await handler.handle(envelope(payload, payload['reason'] === undefined ? 1 : 2));
    expect(calls).toEqual([]);
  });

  it('fails for good on a payload that breaks its contract, without echoing it', async () => {
    const { handler } = make();
    const failure = handler.handle(envelope({ contactId: CONTACT, from: null, to: COMPANY, reason: 'DOMAIN_ADDED', email: 'jane@acme.example.com' }));
    await expect(failure).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(failure).rejects.not.toThrow(/jane/);
  });

  it('throws a conflict as it is, so that the dispatcher retries it (what changed stays changed)', async () => {
    const conflict = new ConcurrencyError('Ticket', ID);
    const { handler } = make(Err(conflict));
    await expect(handler.handle(envelope({ contactId: CONTACT, from: null, to: COMPANY, reason: 'DOMAIN_ADDED' }))).rejects.toBe(conflict);
  });
});
