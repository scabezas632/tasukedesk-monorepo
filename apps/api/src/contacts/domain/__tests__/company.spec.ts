import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Company, companyNameKey } from '../company.js';
import { FreeEmailDomainNotAllowedError, InvalidCompanyDataError } from '../company.errors.js';
import { StaticFreeEmailProviders } from '../free-email-providers.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const providers = new StaticFreeEmailProviders();
const aCompany = (name = 'Acme Construcciones'): Company => expectOk(Company.create({ name }, ctx()));
const eventsOf = (company: Company) => company.peekEvents().map((e) => [e.type, e.payload]);

describe('Company (docs/03: the requester\'s company, found by the e-mail domain of its people)', () => {
  describe('create', () => {
    it('is a company without domains, recording its id but never its name', () => {
      const company = aCompany('  Acme Construcciones ');
      expect(company.toSnapshot()).toEqual({ id: company.id, version: 0, name: 'Acme Construcciones', domains: [] });
      expect(eventsOf(company)).toEqual([['contacts.company-created', { companyId: company.id }]]);
      expect(company.peekEvents()[0]).toMatchObject({ aggregateType: 'Company', aggregateId: company.id, productId: null });
    });

    it.each([
      ['a blank name', '   '],
      ['a name over 200 characters', 'x'.repeat(201)],
      ['a name over 200 characters written with combining accents', 'é'.repeat(201)],
    ])('rejects %s', (_, name) => {
      expect(expectErr(Company.create({ name }, ctx()), InvalidCompanyDataError).field).toBe('name');
    });

    it.each([
      ['exactly 200 characters', 'x'.repeat(200)],
      ['200 accented letters written with combining accents', 'é'.repeat(200)],
    ])('accepts %s', (_, name) => {
      expectOk(Company.create({ name }, ctx()));
    });

    it('keeps the name in one Unicode form', () => {
      expect(aCompany('Construcción Sur').toSnapshot().name).toBe('Construcción Sur');
    });
  });

  describe('rename', () => {
    it('keeps the id and the domains, changes the name, and records the company but never the name', () => {
      const company = aCompany('Acme');
      expectOk(company.addDomain('acme.example.com', providers, ctx()));
      company.pullEvents();
      expectOk(company.rename('  Acme Construcciones ', ctx()));
      expect(company.toSnapshot()).toMatchObject({ id: company.id, name: 'Acme Construcciones', domains: ['acme.example.com'] });
      expect(eventsOf(company)).toEqual([['contacts.company-renamed', { companyId: company.id }]]);
      expect(JSON.stringify(company.peekEvents())).not.toContain('Construcciones');
    });

    it('is idempotent: the name it already has, however it is padded or composed, changes nothing and records nothing', () => {
      const company = aCompany('Construcción Sur');
      company.pullEvents();
      expectOk(company.rename('  Construcción Sur ', ctx()));
      expectOk(company.rename('Construccio\u0301n Sur', ctx()));
      expect(company.peekEvents()).toEqual([]);
    });

    it('accepts a change of letter case only: the name is what people read, the key is what makes it unique', () => {
      const company = aCompany('acme');
      company.pullEvents();
      expectOk(company.rename('ACME', ctx()));
      expect(company.toSnapshot().name).toBe('ACME');
      expect(eventsOf(company)).toHaveLength(1);
    });

    it.each([
      ['a blank name', '   '],
      ['a name over 200 characters', 'x'.repeat(201)],
      ['a name over 200 characters written with combining accents', 'é'.repeat(201)],
    ])('rejects %s, keeping the name', (_, name) => {
      const company = aCompany('Acme');
      company.pullEvents();
      expect(expectErr(company.rename(name, ctx()), InvalidCompanyDataError).field).toBe('name');
      expect(company.toSnapshot().name).toBe('Acme');
      expect(company.peekEvents()).toEqual([]);
    });
  });

  describe('removeDomain', () => {
    it('takes the domain out, in any form it is typed, keeping the others, and records the company and the domain', () => {
      const company = aCompany('Acme');
      expectOk(company.addDomain('acme.example.com', providers, ctx()));
      expectOk(company.addDomain('acme.example.org', providers, ctx()));
      company.pullEvents();
      expectOk(company.removeDomain(' @ACME.example.com ', ctx()));
      expect(company.toSnapshot().domains).toEqual(['acme.example.org']);
      expect(eventsOf(company)).toEqual([['contacts.company-domain-removed', { companyId: company.id, domain: 'acme.example.com' }]]);
    });

    it('is idempotent: a domain the company does not have changes nothing and records nothing', () => {
      const company = aCompany('Acme');
      expectOk(company.addDomain('acme.example.com', providers, ctx()));
      company.pullEvents();
      expectOk(company.removeDomain('other.example.com', ctx()));
      expect(company.toSnapshot().domains).toEqual(['acme.example.com']);
      expect(company.peekEvents()).toEqual([]);
    });

    it('can take out a domain that is a free provider now: a list that changed since it was added must stay removable', () => {
      // A company stored before the provider joined the list: it holds a domain that `addDomain` would refuse today.
      const company = Company.fromSnapshot({ id: aCompany('Acme').id, version: 1, name: 'Acme', domains: ['gmail.com', 'acme.example.com'] });
      expect(expectErr(company.addDomain('gmail.com', providers, ctx()), FreeEmailDomainNotAllowedError)).toBeDefined(); // the premise: adding it is refused
      expectOk(company.removeDomain('gmail.com', ctx()));
      expect(company.toSnapshot().domains).toEqual(['acme.example.com']);
      expect(eventsOf(company)).toEqual([['contacts.company-domain-removed', { companyId: company.id, domain: 'gmail.com' }]]);
    });

    it.each(['', 'jane@acme.example.com', 'localhost', 'https://acme.example.com'])('refuses %j as a domain, naming the field only', (raw) => {
      const company = aCompany('Acme');
      expect(expectErr(company.removeDomain(raw, ctx()), InvalidCompanyDataError).field).toBe('domain');
    });
  });

  describe('companyNameKey (what makes two names "the same company")', () => {
    it.each([
      ['letter case', 'Construcción Sur', 'CONSTRUCCIÓN SUR'],
      ['surrounding blanks', ' Acme ', 'acme'],
      ['the form of an accent', 'Construcción', 'Construcción'],
    ])('ignores %s', (_, a, b) => {
      expect(companyNameKey(a)).toBe(companyNameKey(b));
    });

    it('keeps real differences', () => {
      expect(companyNameKey('Acme Sur')).not.toBe(companyNameKey('Acme Norte'));
    });
  });

  describe('addDomain', () => {
    it('adds the domain in its normalized form and records it (a domain is not personal data)', () => {
      const company = aCompany();
      company.acknowledgeEvents(company.peekEvents());
      expectOk(company.addDomain('  @ACME.example.com ', providers, ctx()));
      expect(company.toSnapshot().domains).toEqual(['acme.example.com']);
      expect(company.hasDomain('Acme.Example.com')).toBe(true);
      expect(eventsOf(company)).toEqual([['contacts.company-domain-added', { companyId: company.id, domain: 'acme.example.com' }]]);
    });

    it('is idempotent: a domain it already has changes nothing and records nothing', () => {
      const company = aCompany();
      expectOk(company.addDomain('acme.example.com', providers, ctx()));
      company.acknowledgeEvents(company.peekEvents());
      expectOk(company.addDomain('ACME.example.com', providers, ctx()));
      expect(company.toSnapshot().domains).toEqual(['acme.example.com']);
      expect(company.peekEvents()).toEqual([]);
    });

    it('holds several domains', () => {
      const company = aCompany();
      expectOk(company.addDomain('acme.example.com', providers, ctx()));
      expectOk(company.addDomain('acme-group.example.org', providers, ctx()));
      expect(company.toSnapshot().domains).toEqual(['acme.example.com', 'acme-group.example.org']);
    });

    it.each(['gmail.com', 'GMAIL.com', '@hotmail.com', 'yahoo.es'])('refuses the free provider %s: it identifies nobody', (domain) => {
      const company = aCompany();
      company.acknowledgeEvents(company.peekEvents());
      expectErr(company.addDomain(domain, providers, ctx()), FreeEmailDomainNotAllowedError);
      expect(company.toSnapshot().domains).toEqual([]);
      expect(company.peekEvents()).toEqual([]);
    });

    it.each(['', 'localhost', 'jane@acme.example.com', 'https://acme.example.com', '203.0.113.7'])('refuses %j, which is not a domain', (domain) => {
      expect(expectErr(aCompany().addDomain(domain, providers, ctx()), InvalidCompanyDataError).field).toBe('domain');
    });

    it('holds at most 50 domains', () => {
      const company = aCompany();
      for (let i = 0; i < 50; i += 1) expectOk(company.addDomain(`d${i}.example.com`, providers, ctx()));
      expect(expectErr(company.addDomain('one-more.example.com', providers, ctx()), InvalidCompanyDataError).field).toBe('domain');
      expectOk(company.addDomain('d7.example.com', providers, ctx())); // a domain it already has is still fine
    });
  });

  it('round-trips through a snapshot without sharing state', () => {
    const company = aCompany();
    expectOk(company.addDomain('acme.example.com', providers, ctx()));
    const snapshot = { ...company.toSnapshot(), version: 3 };
    const copy = Company.fromSnapshot(snapshot);
    expect(copy.toSnapshot()).toEqual(snapshot);
    snapshot.domains.push('tampered.example.com');
    expect(copy.toSnapshot().domains).toEqual(['acme.example.com']);
    expect(copy.peekEvents()).toEqual([]);
  });
});
