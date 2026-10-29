import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { LinkContactsByCompanyDomain, LinkContactsByCompanyDomainCommand } from '../../../application/link-contacts-by-company-domain.js';
import { ContactCompanyDomainHandler } from '../contact-company-domain.handler.js';

const COMPANY = '00000000-0000-7000-8000-0000000000c1';
const ID = '00000000-0000-7000-8000-0000000000e1';

const envelope = (payload: Record<string, unknown>): EventEnvelope => ({
  id: ID, type: 'contacts.company-domain-added', schemaVersion: 1, occurredAt: new Date('2026-10-29T09:00:00.000Z'), aggregateType: 'Company', aggregateId: COMPANY,
  aggregateVersion: 2, tenantId: TEST_TENANT_ID, productId: null, actor: { type: 'AGENT', id: ID }, correlationId: 'corr', causationId: 'cause', payload,
});

/** ADR-0092 §1: contacts' reaction to a domain added to a company; the handler only translates the event into a command of the system. */
describe('ContactCompanyDomainHandler', () => {
  type Outcome = Result<{ linked: number }, ConcurrencyError>;
  const make = (outcome: Outcome = Ok({ linked: 1 })) => {
    const calls: LinkContactsByCompanyDomainCommand[] = [];
    const link = { execute: (command: LinkContactsByCompanyDomainCommand) => { calls.push(command); return Promise.resolve(outcome); } } as unknown as LinkContactsByCompanyDomain;
    return { calls, handler: new ContactCompanyDomainHandler(link) };
  };

  it('listens to added domains under a consumer name of its own', () => {
    const { handler } = make();
    expect(handler.eventTypes).toEqual(['contacts.company-domain-added']);
    expect(handler.consumer).toBe('contacts-company-domain-link');
  });

  it('links the contacts of the domain to the company as the system of the tenant, never as the admin who added it', async () => {
    const { handler, calls } = make();
    await handler.handle(envelope({ companyId: COMPANY, domain: 'acme.example.com' }));
    expect(calls).toEqual([{ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'company-domain' }, companyId: COMPANY, domain: 'acme.example.com', correlationId: 'corr', causationId: ID }]);
  });

  it('fails for good on a payload that breaks its contract, without echoing it', async () => {
    const { handler } = make();
    const failure = handler.handle(envelope({ companyId: COMPANY, domain: 'acme.example.com', email: 'jane@acme.example.com' }));
    await expect(failure).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(failure).rejects.not.toThrow(/jane/);
  });

  it('throws a conflict as it is, so that the dispatcher retries it (what was linked stays linked)', async () => {
    const conflict = new ConcurrencyError('Contact', ID);
    const { handler } = make(Err(conflict));
    await expect(handler.handle(envelope({ companyId: COMPANY, domain: 'acme.example.com' }))).rejects.toBe(conflict);
  });
});
