import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryCompanySuggestionStore } from '../../../../../test/in-memory/in-memory-company-suggestion.store.js';
import { InMemoryCompanyRepository } from '../../../../../test/in-memory/in-memory-company.repository.js';
import { InMemoryContactRepository } from '../../../../../test/in-memory/in-memory-contact.repository.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { RefreshCompanySuggestion } from '../../../application/refresh-company-suggestion.js';
import { Company } from '../../../domain/company.js';
import { Contact } from '../../../domain/contact.js';
import { StaticFreeEmailProviders } from '../../../domain/free-email-providers.js';
import { CompanySuggestionsHandler } from '../company-suggestions.handler.js';

const envelopeOf = (event: DomainEvent): EventEnvelope => ({ ...event, aggregateVersion: 1 });

/** ADR-0092 §3: the recount of a domain's suggestion on every event that can change it; repeated or reordered events converge on the same row. */
describe('CompanySuggestionsHandler', () => {
  const make = () => {
    const contacts = new InMemoryContactRepository();
    const companies = new InMemoryCompanyRepository();
    const store = new InMemoryCompanySuggestionStore();
    const ids = new FakeIdGenerator();
    const ctx = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-29T10:00:00.000Z')), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
    const providers = new StaticFreeEmailProviders();
    const handler = new CompanySuggestionsHandler(new RefreshCompanySuggestion(contacts, companies, providers, store, ids));
    const rows = () => store.all().map(({ domain, contactCount, dismissed }) => ({ domain, contactCount, dismissed }));
    /** The events the stores recorded so far that the handler listens to, as the dispatcher hands them over, then forgotten. */
    const drained = (): EventEnvelope[] =>
      [...contacts.outbox.splice(0), ...companies.outbox.splice(0)].filter((event) => (handler.eventTypes as readonly string[]).includes(event.type)).map(envelopeOf);
    return { contacts, companies, handler, ctx, providers, rows, drained };
  };

  it('listens to every event that can change a suggestion, under a consumer name of its own', () => {
    const { handler } = make();
    expect(handler.consumer).toBe('contacts-company-suggestions');
    expect([...handler.eventTypes].sort()).toEqual([
      'contacts.company-domain-added', 'contacts.company-domain-removed', 'contacts.contact-company-changed', 'contacts.contact-created', 'contacts.contact-details-changed',
    ]);
  });

  it('counts the domain of a new contact, of a changed address and of a change of company; and a domain a company takes or lets go', async () => {
    const { contacts, companies, handler, ctx, providers, rows, drained } = make();
    const jane = expectOk(Contact.create({ email: 'jane@acme.example.com', displayName: 'Jane Doe' }, ctx));
    expectOk(await contacts.save(jane));
    for (const event of drained()) await handler.handle(event);
    expect(rows()).toEqual([{ domain: 'acme.example.com', contactCount: 1, dismissed: false }]);

    const moved = (await contacts.findById(jane.id)).unwrap();
    expectOk(moved.changeDetails({ email: 'jane@beta.example.com' }, ctx));
    expectOk(await contacts.save(moved));
    for (const event of drained()) await handler.handle(event);
    expect(rows()).toContainEqual({ domain: 'beta.example.com', contactCount: 1, dismissed: false });

    const beta = expectOk(Company.create({ name: 'Beta' }, ctx));
    expectOk(beta.addDomain('beta.example.com', providers, ctx));
    expectOk(await companies.save(beta));
    for (const event of drained()) await handler.handle(event);
    expect(rows().map((row) => row.domain)).not.toContain('beta.example.com');

    const reloaded = (await companies.findById(beta.id)).unwrap();
    expectOk(reloaded.removeDomain('beta.example.com', ctx));
    expectOk(await companies.save(reloaded));
    for (const event of drained()) await handler.handle(event);
    expect(rows()).toContainEqual({ domain: 'beta.example.com', contactCount: 1, dismissed: false });

    const linked = (await contacts.findById(jane.id)).unwrap();
    expectOk(linked.changeCompany(beta.id, 'CONTACT_LINK', ctx));
    expectOk(await contacts.save(linked));
    for (const event of drained()) await handler.handle(event);
    expect(rows().map((row) => row.domain)).not.toContain('beta.example.com');
  });

  it('converges on replays and out of order: every event again, newest first, leaves the same rows', async () => {
    const { contacts, handler, ctx, rows, drained } = make();
    const events: EventEnvelope[] = [];
    for (const email of ['a@acme.example.com', 'b@acme.example.com', 'c@gmail.com']) {
      expectOk(await contacts.save(expectOk(Contact.create({ email, displayName: 'Jane Doe' }, ctx))));
      events.push(...drained());
    }
    const b = (await contacts.findById(events[1]?.aggregateId ?? '')).unwrap();
    expectOk(b.changeCompany('00000000-0000-7000-8000-0000000000c9', 'CONTACT_LINK', ctx));
    expectOk(await contacts.save(b));
    events.push(...drained());

    for (const event of events) await handler.handle(event);
    const once = rows();
    for (const event of [...events].reverse()) await handler.handle(event);
    for (const event of events) await handler.handle(event);

    expect(once).toEqual([{ domain: 'acme.example.com', contactCount: 1, dismissed: false }]);
    expect(rows()).toEqual(once);
  });

  it('fails for good on a payload that breaks its contract, without echoing it', async () => {
    const { handler } = make();
    const failure = handler.handle({
      id: '00000000-0000-7000-8000-0000000000e1', type: 'contacts.company-domain-added', schemaVersion: 1, occurredAt: new Date(), aggregateType: 'Company', aggregateId: '00000000-0000-7000-8000-0000000000c1',
      aggregateVersion: 2, tenantId: TEST_TENANT_ID, productId: null, actor: { type: 'SYSTEM', id: 'x' }, correlationId: 'corr', causationId: 'cause', payload: { companyId: '00000000-0000-7000-8000-0000000000c1', domain: 'jane@acme.example.com' },
    });
    await expect(failure).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(failure).rejects.not.toThrow(/jane/);
  });
});
