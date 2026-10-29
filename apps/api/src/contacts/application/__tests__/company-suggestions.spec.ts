import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCompanySuggestionStore } from '../../../../test/in-memory/in-memory-company-suggestion.store.js';
import { InMemoryCompanyRepository } from '../../../../test/in-memory/in-memory-company.repository.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { Company } from '../../domain/company.js';
import { CompanyAdministrationNotAllowedError, CompanySuggestionNotFoundError } from '../../domain/company.errors.js';
import { Contact } from '../../domain/contact.js';
import { StaticFreeEmailProviders } from '../../domain/free-email-providers.js';
import { CompanyAdministrationPolicy } from '../company-administration.policy.js';
import { DismissCompanySuggestion } from '../dismiss-company-suggestion.js';
import { ListCompanySuggestions } from '../list-company-suggestions.js';
import { RefreshCompanySuggestion } from '../refresh-company-suggestion.js';
import { RestoreCompanySuggestion } from '../restore-company-suggestion.js';

const ADMIN: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const member = (role: 'PRODUCT_ADMIN' | 'SUPERVISOR' | 'AGENT'): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds: [] });
const NOT_ADMINS: Array<[string, ActorRef]> = [
  ['a PRODUCT_ADMIN', member('PRODUCT_ADMIN')],
  ['a SUPERVISOR', member('SUPERVISOR')],
  ['an AGENT', member('AGENT')],
  ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' }],
];

/** ADR-0092 §3, §5, §6: the suggestions of companies by domain, kept by a recount, read and decided by the organization admin only. */
describe('company suggestions: RefreshCompanySuggestion, ListCompanySuggestions, DismissCompanySuggestion, RestoreCompanySuggestion', () => {
  let contacts: InMemoryContactRepository;
  let companies: InMemoryCompanyRepository;
  let store: InMemoryCompanySuggestionStore;
  let events: InMemoryEventRecorder;
  let refresh: RefreshCompanySuggestion;
  let list: ListCompanySuggestions;
  let dismiss: DismissCompanySuggestion;
  let restore: RestoreCompanySuggestion;
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-29T10:00:00.000Z')), ids);
  const seed = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
  const providers = new StaticFreeEmailProviders();

  beforeEach(() => {
    contacts = new InMemoryContactRepository();
    companies = new InMemoryCompanyRepository();
    store = new InMemoryCompanySuggestionStore();
    events = new InMemoryEventRecorder();
    const policy = new CompanyAdministrationPolicy();
    refresh = new RefreshCompanySuggestion(contacts, companies, providers, store, ids);
    list = new ListCompanySuggestions(store, refresh, policy);
    dismiss = new DismissCompanySuggestion(store, events, policy, new InMemoryUnitOfWork(), contexts);
    restore = new RestoreCompanySuggestion(store, refresh, events, policy, new InMemoryUnitOfWork(), contexts);
  });

  const aContact = async (email: string, companyId: string | null = null): Promise<Contact> => {
    const contact = expectOk(Contact.create({ email, displayName: 'Jane Doe', companyId }, seed));
    expectOk(await contacts.save(contact));
    return contact;
  };
  const aCompany = async (name: string, ...domains: string[]): Promise<Company> => {
    const company = expectOk(Company.create({ name }, seed));
    for (const domain of domains) expectOk(company.addDomain(domain, providers, seed));
    expectOk(await companies.save(company));
    return company;
  };
  const reloadedCompany = async (id: string): Promise<Company> => (await companies.findById(id)).unwrap();
  const reloadedContact = async (id: string): Promise<Contact> => (await contacts.findById(id)).unwrap();
  const rows = () => store.all().map(({ domain, contactCount, dismissed }) => ({ domain, contactCount, dismissed })).sort((a, b) => a.domain.localeCompare(b.domain));
  const listed = async (includeDismissed = false) => expectOk(await list.execute({ actor: ADMIN, includeDismissed })).items;

  describe('RefreshCompanySuggestion: the recount of a domain', () => {
    it('counts the contacts of exactly that domain without company, whichever way it is named', async () => {
      await aContact('jane@acme.example.com');
      const john = await aContact('john@acme.example.com');
      await aContact('sub@eu.acme.example.com');
      await aContact('taken@acme.example.com', (await aCompany('Other', 'other.example.org')).id);

      expect(await refresh.execute({ domain: 'ACME.example.com' })).toEqual({ contactCount: 2 });
      expect(await refresh.execute({ contactId: john.id.toUpperCase() })).toEqual({ contactCount: 2 });
      expect(rows()).toEqual([{ domain: 'acme.example.com', contactCount: 2, dismissed: false }]);
    });

    it('never suggests a free mailbox provider, however many contacts use it', async () => {
      await aContact('jane@gmail.com');
      const john = await aContact('john@gmail.com');
      expect(await refresh.execute({ contactId: john.id })).toEqual({ contactCount: 0 });
      expect(rows()).toEqual([]);
    });

    it('drops a domain once a company owns it, and suggests it again once the company lets it go', async () => {
      await aContact('jane@acme.example.com');
      await refresh.execute({ domain: 'acme.example.com' });
      const acme = await reloadedCompany((await aCompany('Acme', 'acme.example.com')).id);
      await refresh.execute({ domain: 'acme.example.com' });
      expect(rows()).toEqual([]);

      expectOk(acme.removeDomain('acme.example.com', seed));
      expectOk(await companies.save(acme));
      await refresh.execute({ domain: 'acme.example.com' });
      expect(rows()).toEqual([{ domain: 'acme.example.com', contactCount: 1, dismissed: false }]);
    });

    it('converges whatever the order and however often it runs: it counts, it never adds or takes away', async () => {
      const jane = await aContact('jane@acme.example.com');
      const john = await reloadedContact((await aContact('john@acme.example.com')).id);
      const acme = await aCompany('Acme');
      expectOk(john.changeCompany(acme.id, 'CONTACT_LINK', seed));
      expectOk(await contacts.save(john));

      // The events of both contacts, replayed, out of order: the creation of john after his change of company.
      for (const command of [{ contactId: john.id }, { contactId: jane.id }, { contactId: john.id }, { domain: 'acme.example.com' }, { contactId: jane.id }]) await refresh.execute(command);

      expect(rows()).toEqual([{ domain: 'acme.example.com', contactCount: 1, dismissed: false }]);
    });

    it('does nothing for a contact that does not exist or for what is not a domain', async () => {
      expect(await refresh.execute({ contactId: '00000000-0000-7000-8000-0000000000e9' })).toEqual({ contactCount: 0 });
      expect(await refresh.execute({ contactId: 'not-an-id' })).toEqual({ contactCount: 0 });
      expect(await refresh.execute({ domain: 'not a domain' })).toEqual({ contactCount: 0 });
      expect(rows()).toEqual([]);
    });
  });

  describe('ListCompanySuggestions', () => {
    it('lists the domain and its number only, the most contacts first, without the dismissed ones unless asked', async () => {
      for (const email of ['a@many.example.com', 'b@many.example.com', 'c@few.example.com', 'd@hidden.example.com']) await aContact(email);
      for (const domain of ['many.example.com', 'few.example.com', 'hidden.example.com']) await refresh.execute({ domain });
      expectOk(await dismiss.execute({ actor: ADMIN, domain: 'hidden.example.com' }));

      expect(await listed()).toEqual([{ domain: 'many.example.com', contactCount: 2, dismissed: false }, { domain: 'few.example.com', contactCount: 1, dismissed: false }]);
      expect(await listed(true)).toEqual([
        { domain: 'many.example.com', contactCount: 2, dismissed: false },
        { domain: 'few.example.com', contactCount: 1, dismissed: false },
        { domain: 'hidden.example.com', contactCount: 1, dismissed: true },
      ]);
    });

    it('counts each row again as it reads it: a domain whose contacts left it (an address changed) is dropped, a stale number is put right', async () => {
      const jane = await reloadedContact((await aContact('jane@old.example.com')).id);
      await aContact('john@stale.example.com');
      await refresh.execute({ domain: 'old.example.com' });
      await refresh.execute({ domain: 'stale.example.com' });
      expectOk(jane.changeDetails({ email: 'jane@new.example.com' }, seed));
      expectOk(await contacts.save(jane)); // the change names the contact only: the recount of its event finds the new domain, never the old one
      await refresh.execute({ contactId: jane.id });
      await aContact('ann@stale.example.com'); // no recount ran for it

      expect(await listed()).toEqual([{ domain: 'stale.example.com', contactCount: 2, dismissed: false }, { domain: 'new.example.com', contactCount: 1, dismissed: false }]);
      expect(rows()).toEqual([{ domain: 'new.example.com', contactCount: 1, dismissed: false }, { domain: 'stale.example.com', contactCount: 2, dismissed: false }]);
    });

    it('pages by cursor: each suggestion once, and no cursor after the last page', async () => {
      for (let i = 1; i <= 5; i += 1) {
        for (let j = 0; j < i; j += 1) await aContact(`p${j}@d${i}.example.com`);
        await refresh.execute({ domain: `d${i}.example.com` });
      }
      const seen: string[] = [];
      let cursor: string | undefined;
      for (;;) {
        const page = expectOk(await list.execute({ actor: ADMIN, limit: 2, ...(cursor === undefined ? {} : { cursor }) }));
        seen.push(...page.items.map((item) => item.domain));
        if (page.nextCursor === null) break;
        cursor = page.nextCursor;
      }
      expect(seen).toEqual(['d5.example.com', 'd4.example.com', 'd3.example.com', 'd2.example.com', 'd1.example.com']);
    });

    it('pages deterministically while its own recounts move rows: a row that falls behind the cursor is shown once, where it now belongs', async () => {
      const ofD5: string[] = [];
      for (let i = 1; i <= 5; i += 1) {
        for (let j = 0; j < i; j += 1) {
          const contact = await aContact(`p${j}@d${i}.example.com`);
          if (i === 5) ofD5.push(contact.id);
        }
        await refresh.execute({ domain: `d${i}.example.com` });
      }
      for (const id of ofD5.slice(1)) {
        const contact = await reloadedContact(id);
        expectOk(contact.changeDetails({ email: `${id}@elsewhere.example.com` }, seed));
        expectOk(await contacts.save(contact)); // d5 now has 1 contact, though the store still says 5: the first page recounts it behind its own cursor
      }

      const pages: Array<Array<[string, number]>> = [];
      let cursor: string | undefined;
      for (;;) {
        const page = expectOk(await list.execute({ actor: ADMIN, limit: 2, ...(cursor === undefined ? {} : { cursor }) }));
        pages.push(page.items.map((item) => [item.domain, item.contactCount]));
        if (page.nextCursor === null) break;
        cursor = page.nextCursor;
      }

      expect(pages).toEqual([
        [['d4.example.com', 4]],
        [['d3.example.com', 3], ['d2.example.com', 2]],
        [['d1.example.com', 1], ['d5.example.com', 1]],
      ]);
    });

    it('keeps the order of the stored page whatever order its recounts finish in', async () => {
      for (let i = 1; i <= 30; i += 1) {
        for (let j = 0; j < (i % 7) + 1; j += 1) await aContact(`p${j}@e${i}.example.com`);
        await refresh.execute({ domain: `e${i}.example.com` });
      }
      const items = expectOk(await list.execute({ actor: ADMIN, limit: 100 })).items;
      const order = store.all().sort((a, b) => b.contactCount - a.contactCount || (a.id < b.id ? -1 : 1)).map((row) => row.domain);
      expect(items.map((item) => item.domain)).toEqual(order);
    });

    it.each([['limit', { limit: 0 }], ['limit', { limit: 101 }], ['cursor', { cursor: 'not-a-cursor' }], ['cursor', { cursor: Buffer.from(JSON.stringify([0, 'x'])).toString('base64url') }]] as const)(
      'refuses a %s that cannot exist with INVALID_LIST_QUERY',
      async (field, query) => {
        expect(expectErr(await list.execute({ actor: ADMIN, ...query }), InvalidListQueryError).field).toBe(field);
      },
    );

    it.each(NOT_ADMINS)('refuses %s (only the organization admin writes companies), before anything is read', async (_, actor) => {
      expectErr(await list.execute({ actor }), CompanyAdministrationNotAllowedError);
    });
  });

  describe('DismissCompanySuggestion and RestoreCompanySuggestion', () => {
    beforeEach(async () => {
      await aContact('jane@acme.example.com');
      await refresh.execute({ domain: 'acme.example.com' });
    });
    const suggestionId = () => store.all()[0]?.id;

    it('dismisses a suggestion in the admin\'s name, by its id, and restores it the same way', async () => {
      expectOk(await dismiss.execute({ actor: ADMIN, domain: '@ACME.example.com' }));
      expect(rows()).toEqual([{ domain: 'acme.example.com', contactCount: 1, dismissed: true }]);
      expectOk(await restore.execute({ actor: ADMIN, domain: 'acme.example.com' }));
      expect(rows()).toEqual([{ domain: 'acme.example.com', contactCount: 1, dismissed: false }]);

      expect(events.events.map((e) => [e.type, e.aggregateType, e.aggregateId, e.payload, e.actor])).toEqual([
        ['contacts.company-suggestion-dismissed', 'CompanySuggestion', suggestionId(), { suggestionId: suggestionId() }, { type: 'AGENT', id: '00000000-0000-7000-8000-00000000ad01' }],
        ['contacts.company-suggestion-restored', 'CompanySuggestion', suggestionId(), { suggestionId: suggestionId() }, { type: 'AGENT', id: '00000000-0000-7000-8000-00000000ad01' }],
      ]);
      expect(JSON.stringify(events.events)).not.toContain('acme');
    });

    it('is idempotent: dismissing a dismissed suggestion, or restoring one that is not, records nothing', async () => {
      expectOk(await restore.execute({ actor: ADMIN, domain: 'acme.example.com' }));
      expectOk(await dismiss.execute({ actor: ADMIN, domain: 'acme.example.com' }));
      expectOk(await dismiss.execute({ actor: ADMIN, domain: 'acme.example.com' }));
      expect(events.events.map((e) => e.type)).toEqual(['contacts.company-suggestion-dismissed']);
    });

    it('counts a restored suggestion again: it comes back with the number its contacts have now', async () => {
      expectOk(await dismiss.execute({ actor: ADMIN, domain: 'acme.example.com' }));
      await aContact('john@acme.example.com'); // no recount ran for it

      expectOk(await restore.execute({ actor: ADMIN, domain: 'acme.example.com' }));

      expect(rows()).toEqual([{ domain: 'acme.example.com', contactCount: 2, dismissed: false }]);
    });

    it('restores a suggestion whose contacts are gone by removing it (no row is kept at 0 unless dismissed), audited the same way', async () => {
      expectOk(await dismiss.execute({ actor: ADMIN, domain: 'acme.example.com' }));
      const id = suggestionId();
      await aCompany('Acme', 'acme.example.com');
      await refresh.execute({ domain: 'acme.example.com' });
      expect(rows()).toEqual([{ domain: 'acme.example.com', contactCount: 0, dismissed: true }]);

      expectOk(await restore.execute({ actor: ADMIN, domain: 'acme.example.com' }));

      expect(rows()).toEqual([]);
      expect(events.events.map((e) => [e.type, e.aggregateId])).toEqual([['contacts.company-suggestion-dismissed', id], ['contacts.company-suggestion-restored', id]]);
      expectErr(await dismiss.execute({ actor: ADMIN, domain: 'acme.example.com' }), CompanySuggestionNotFoundError);
      expectErr(await restore.execute({ actor: ADMIN, domain: 'acme.example.com' }), CompanySuggestionNotFoundError); // it is no suggestion any more
      expect(events.events).toHaveLength(2);
    });

    it('keeps a dismissed domain dismissed while its contacts come and go, and never suggests it again until restored', async () => {
      expectOk(await dismiss.execute({ actor: ADMIN, domain: 'acme.example.com' }));
      const acme = await reloadedCompany((await aCompany('Acme', 'acme.example.com')).id);
      await refresh.execute({ domain: 'acme.example.com' });
      expectOk(acme.removeDomain('acme.example.com', seed));
      expectOk(await companies.save(acme));
      await refresh.execute({ domain: 'acme.example.com' });
      expect(await listed()).toEqual([]);
      expect(await listed(true)).toEqual([{ domain: 'acme.example.com', contactCount: 1, dismissed: true }]);
    });

    it('answers COMPANY_SUGGESTION_NOT_FOUND for a domain that is no suggestion, or what is not a domain, writing nothing', async () => {
      for (const domain of ['nobody.example.com', 'gmail.com', 'not a domain']) {
        expectErr(await dismiss.execute({ actor: ADMIN, domain }), CompanySuggestionNotFoundError);
        expectErr(await restore.execute({ actor: ADMIN, domain }), CompanySuggestionNotFoundError);
      }
      expect(events.events).toEqual([]);
    });

    it.each(NOT_ADMINS)('refuses %s, changing nothing', async (_, actor) => {
      expectErr(await dismiss.execute({ actor, domain: 'acme.example.com' }), CompanyAdministrationNotAllowedError);
      expectOk(await dismiss.execute({ actor: ADMIN, domain: 'acme.example.com' }));
      expectErr(await restore.execute({ actor, domain: 'acme.example.com' }), CompanyAdministrationNotAllowedError);
      expect(rows()).toEqual([{ domain: 'acme.example.com', contactCount: 1, dismissed: true }]);
      expect(events.events).toHaveLength(1);
    });
  });
});
