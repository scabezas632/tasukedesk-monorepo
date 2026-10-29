import { companyCreatedSchema, companyListSchema, companySchema } from '@tasuke/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { LETTERED_COMPANY, LETTERED_CONTACT, storeCompany, storeContact } from './support/lettered-ids.js';
import { captureLogs } from './support/log-capture.js';
import { UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const SECRET_COMPANY_NAME = 'Secret company name';

/**
 * The registry of companies through the real app (ADR-0032, ADR-0036): shared by every product, so it is kept by a PLATFORM_ADMIN and read by them and by a PRODUCT_ADMIN of any product: a PRODUCT_ADMIN holds no role
 * in it. The guard only authenticates; the use case authorizes (golden rule 9). Names and domains are not personal data, and the name is audited and logged nowhere.
 */
describe('companies through the app: /v1/companies', () => {
  const world = configurationWorld();
  const { w } = world;
  const logs = captureLogs();

  beforeEach(() => {
    logs.start();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const create = (who: Headers, body: unknown) => w.as(w.http.post('/v1/companies'), who).send(body as object);
  const list = (who: Headers, query = '') => w.as(w.http.get(`/v1/companies${query}`), who);
  const read = (who: Headers, companyId: string) => w.as(w.http.get(`/v1/companies/${companyId}`), who);
  const rename = (who: Headers, companyId: string, body: unknown) => w.as(w.http.put(`/v1/companies/${companyId}/name`), who).send(body as object);
  const removeDomain = (who: Headers, companyId: string, domain: string) => w.as(w.http.delete(`/v1/companies/${companyId}/domains/${encodeURIComponent(domain)}`), who);
  const addDomain = (who: Headers, companyId: string, body: unknown) => w.as(w.http.post(`/v1/companies/${companyId}/domains`), who).send(body as object);
  const storedContact = (id: string) => w.connection.collection('contacts').findOne({ _id: toBinary(id) });
  /** The company id of a stored contact, as text, or `null`: never `undefined` (a document without the field is a failure of the test, not a contact without company). */
  const companyIdOf = (doc: Record<string, unknown> | null): string | null => {
    expect(doc, 'the contact is stored').not.toBeNull();
    expect(doc, 'the contact has the field').toHaveProperty('companyId');
    return doc?.['companyId'] === null ? null : fromBinary(doc?.['companyId'] as never);
  };
  const storedCompany = (id: string) => w.connection.collection('companies').findOne({ _id: toBinary(id) });
  const owner = () => world.owner;
  const aCompany = async (name: string, ...domains: string[]): Promise<string> => {
    const id = ((await create(owner(), { name }).expect(201)).body as { id: string }).id;
    for (const domain of domains) await addDomain(owner(), id, { domain }).expect(204);
    return id;
  };
  type Page = { items: Array<{ id: string; name: string; domains: string[] }>; nextCursor: string | null };
  /** Everybody who is not a platform admin: a PRODUCT_ADMIN, a SUPERVISOR, an AGENT and the agent of another product. */
  const notPlatformAdmins = async (): Promise<Headers[]> => [(await world.productAdminOf(w.productA)), w.agent(w.sam), w.agent(w.ada), w.agent(w.bob)];

  describe('creating a company (PLATFORM_ADMIN)', () => {
    it('adds a company to the registry: 201 with its id, with no domain yet', async () => {
      const res = await create(owner(), { name: 'Acme Construcciones' }).expect(201);
      expect(companyCreatedSchema.parse(res.body)).toEqual(res.body);
      expect(await storedCompany((res.body as { id: string }).id)).toMatchObject({ name: 'Acme Construcciones', domains: [] });
    });

    it('trims the name as the domain keeps it, and audits the creation by id only, never the name', async () => {
      const id = ((await create(owner(), { name: `  ${SECRET_COMPANY_NAME}  ` }).expect(201)).body as { id: string }).id;
      expect(await storedCompany(id)).toMatchObject({ name: SECRET_COMPANY_NAME });
      await w.dispatcher.drain();
      const entries = await w.audit.listByAggregate('Company', id);
      expect(entries.map((e) => [e.eventType, e.facts, e.actor])).toEqual([['contacts.company-created', { companyId: id }, { type: 'AGENT', id: w.root }]]);
      logs.expectLive();
      expect(JSON.stringify([entries, logs.lines, await w.connection.collection('outbox').find().toArray()])).not.toContain(SECRET_COMPANY_NAME);
    });

    it('answers 409 COMPANY_NAME_TAKEN for a name another company has, whatever its letter case or accent form, writing nothing', async () => {
      await aCompany('Construcción Acme');
      const companies = await w.count('companies');
      for (const name of ['construcción acme', 'CONSTRUCCIÓN ACME', 'Construcción Acme']) {
        expect(w.problem(await create(owner(), { name }).expect(409))).toMatchObject({ code: 'COMPANY_NAME_TAKEN', status: 409 });
      }
      expect(await w.count('companies')).toBe(companies);
    });

    it.each([
      ['no name', {}],
      ['a blank name', { name: '   ' }],
      ['a name over 200 characters', { name: 'x'.repeat(201) }],
      ['domains in the body', { name: 'Acme', domains: ['acme.cl'] }],
      ['an id in the body', { name: 'Acme', id: UNKNOWN }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), writing nothing', async (_, body) => {
      const companies = await w.count('companies');
      expect(w.problem(await create(owner(), body).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(await w.count('companies')).toBe(companies);
    });

    it('refuses everybody who is not a PLATFORM_ADMIN (403), a PRODUCT_ADMIN included, writing nothing', async () => {
      const companies = await w.count('companies');
      for (const who of await notPlatformAdmins()) expect(w.problem(await create(who, { name: 'Acme' }).expect(403)).code).toBe('COMPANY_ADMINISTRATION_NOT_ALLOWED');
      expect(await w.count('companies')).toBe(companies);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await create(await w.customer(), { name: 'Acme' }).expect(401);
      await create(w.service(w.serviceKeyA), { name: 'Acme' }).expect(401);
      await w.http.post('/v1/companies').send({ name: 'Acme' }).expect(401);
    });
  });

  describe('renaming a company (PLATFORM_ADMIN)', () => {
    it('changes the name: 204 with no body, the domains stay, and the audit trail keeps the company and never the name', async () => {
      const id = await aCompany('Acme', 'acme.example.com');
      const res = await rename(owner(), id, { name: `  ${SECRET_COMPANY_NAME}  ` }).expect(204);
      expect(res.text).toBe('');
      expect(await storedCompany(id)).toMatchObject({ name: SECRET_COMPANY_NAME, domains: ['acme.example.com'] });
      expect((await read(owner(), id).expect(200)).body).toMatchObject({ id, name: SECRET_COMPANY_NAME });
      await w.dispatcher.drain();
      const entries = (await w.audit.listByAggregate('Company', id)).filter((e) => e.eventType === 'contacts.company-renamed');
      expect(entries.map((e) => [e.facts, e.actor])).toEqual([[{ companyId: id }, { type: 'AGENT', id: w.root }]]);
      logs.expectLive();
      expect(JSON.stringify([entries, logs.lines, await w.connection.collection('outbox').find().toArray()])).not.toContain(SECRET_COMPANY_NAME);
    });

    it('is a no-op for the name it already has: 204 and nothing is written', async () => {
      const id = await aCompany('Acme');
      const outbox = await w.count('outbox');
      await rename(owner(), id, { name: '  Acme ' }).expect(204);
      expect(await w.count('outbox')).toBe(outbox);
      expect((await storedCompany(id))?.['version']).toBe(1);
    });

    it('keeps the contacts and their company link: the company is the same one under another name', async () => {
      const id = await aCompany('Acme');
      await storeContact(w.app, LETTERED_CONTACT, w.productA, 'linked.person@acme.example.com');
      const admin = await world.productAdminOf(w.productA);
      await w.as(w.http.put(`/v1/products/${w.productA}/contacts/${LETTERED_CONTACT}/company`), admin).send({ companyId: id }).expect(204);
      expect(companyIdOf(await storedContact(LETTERED_CONTACT))).toBe(id);
      await rename(owner(), id, { name: 'Acme Construcciones' }).expect(204);
      expect(companyIdOf(await storedContact(LETTERED_CONTACT))).toBe(id);
      expect((await read(owner(), id).expect(200)).body).toMatchObject({ id, name: 'Acme Construcciones' });
    });

    it('answers 409 COMPANY_NAME_TAKEN for a name another company has, whatever its letter case or accent form, keeping the name', async () => {
      const id = await aCompany('Acme');
      await aCompany('Construcción Sur');
      for (const name of ['construcción sur', 'CONSTRUCCIÓN SUR']) expect(w.problem(await rename(owner(), id, { name }).expect(409))).toMatchObject({ code: 'COMPANY_NAME_TAKEN', status: 409 });
      expect(await storedCompany(id)).toMatchObject({ name: 'Acme' });
    });

    it('lets the company change the letter case of its own name', async () => {
      const id = await aCompany('acme');
      await rename(owner(), id, { name: 'ACME' }).expect(204);
      expect(await storedCompany(id)).toMatchObject({ name: 'ACME' });
    });

    it('finds the company by any spelling of its id', async () => {
      await storeCompany(w.app, LETTERED_COMPANY, 'Lettered');
      await rename(owner(), LETTERED_COMPANY.toUpperCase(), { name: 'Lettered SA' }).expect(204);
      expect(await storedCompany(LETTERED_COMPANY)).toMatchObject({ name: 'Lettered SA' });
    });

    it('answers 404 COMPANY_NOT_FOUND for a company that does not exist or is not an id, without repeating it', async () => {
      expect(w.problem(await rename(owner(), UNKNOWN, { name: 'Acme' }).expect(404))).toMatchObject({ code: 'COMPANY_NOT_FOUND', status: 404 });
      const res = await rename(owner(), encodeURIComponent('ada@example.test'), { name: 'Acme' }).expect(404);
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });

    it.each([
      ['no name', {}],
      ['a blank name', { name: '   ' }],
      ['a name over 200 characters', { name: 'x'.repeat(201) }],
      ['domains in the body', { name: 'Acme', domains: ['acme.cl'] }],
      ['an id in the body', { name: 'Acme', id: UNKNOWN }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), changing nothing', async (_, body) => {
      const id = await aCompany('Acme');
      expect(w.problem(await rename(owner(), id, body).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(await storedCompany(id)).toMatchObject({ name: 'Acme' });
    });

    it('refuses everybody who is not a PLATFORM_ADMIN (403), a PRODUCT_ADMIN included, changing nothing', async () => {
      const id = await aCompany('Acme');
      for (const who of await notPlatformAdmins()) expect(w.problem(await rename(who, id, { name: 'New' }).expect(403)).code).toBe('COMPANY_ADMINISTRATION_NOT_ALLOWED');
      expect(await storedCompany(id)).toMatchObject({ name: 'Acme' });
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      const id = await aCompany('Acme');
      await rename(await w.customer(), id, { name: 'New' }).expect(401);
      await rename(w.service(w.serviceKeyA), id, { name: 'New' }).expect(401);
      await w.http.put(`/v1/companies/${id}/name`).send({ name: 'New' }).expect(401);
    });
  });

  describe('adding a domain (PLATFORM_ADMIN)', () => {
    it('gives the company the domain in its normalized form: 204, and audited with the company and the domain', async () => {
      const id = await aCompany('Acme');
      await addDomain(owner(), id, { domain: '  @ACME.Example.com ' }).expect(204);
      expect((await storedCompany(id))?.['domains']).toEqual(['acme.example.com']);
      await w.dispatcher.drain();
      expect((await w.audit.listByAggregate('Company', id)).filter((e) => e.eventType === 'contacts.company-domain-added').map((e) => e.facts)).toEqual([{ companyId: id, domain: 'acme.example.com' }]);
    });

    it('is idempotent: a domain the company already has writes nothing, in any form', async () => {
      const id = await aCompany('Acme', 'acme.example.com');
      const outbox = await w.count('outbox');
      await addDomain(owner(), id, { domain: 'ACME.example.com' }).expect(204);
      expect(await w.count('outbox')).toBe(outbox);
      expect((await storedCompany(id))?.['domains']).toEqual(['acme.example.com']);
    });

    it('answers 409 COMPANY_DOMAIN_TAKEN for a domain another company owns, writing nothing', async () => {
      await aCompany('Acme', 'acme.example.com');
      const other = await aCompany('Other');
      expect(w.problem(await addDomain(owner(), other, { domain: 'acme.example.com' }).expect(409))).toMatchObject({ code: 'COMPANY_DOMAIN_TAKEN', status: 409 });
      expect((await storedCompany(other))?.['domains']).toEqual([]);
    });

    it('answers 422 FREE_EMAIL_DOMAIN_NOT_ALLOWED for a free mailbox provider: it identifies nobody', async () => {
      const id = await aCompany('Acme');
      expect(w.problem(await addDomain(owner(), id, { domain: 'gmail.com' }).expect(422)).code).toBe('FREE_EMAIL_DOMAIN_NOT_ALLOWED');
      expect((await storedCompany(id))?.['domains']).toEqual([]);
    });

    it('answers 422 INVALID_COMPANY_DATA, naming the field and never the value, for what is not a plain DNS name', async () => {
      const id = await aCompany('Acme');
      for (const domain of ['ada@example.test', 'acme.example.com/path', 'localhost', '10.0.0.1']) {
        const res = await addDomain(owner(), id, { domain }).expect(422);
        expect(w.problem(res)).toMatchObject({ code: 'INVALID_COMPANY_DATA', detail: 'Invalid company data: domain' });
        expect(JSON.stringify(res.body)).not.toContain(domain);
      }
    });

    it.each([
      ['no domain', {}],
      ['an empty domain', { domain: '' }],
      ['a domain that is not text', { domain: 7 }],
      ['a company in the body', { domain: 'acme.cl', companyId: UNKNOWN }],
    ])('refuses %s as a body (422 VALIDATION_FAILED)', async (_, body) => {
      expect(w.problem(await addDomain(owner(), await aCompany('Acme'), body).expect(422)).code).toBe('VALIDATION_FAILED');
    });

    it('finds the company by any spelling of its id', async () => {
      await storeCompany(w.app, LETTERED_COMPANY, 'Lettered'); // an id with letters: its upper case is another text for the same id
      await addDomain(owner(), LETTERED_COMPANY.toUpperCase(), { domain: 'lettered.example.com' }).expect(204);
      expect((await storedCompany(LETTERED_COMPANY))?.['domains']).toEqual(['lettered.example.com']);
    });

    it('answers 404 COMPANY_NOT_FOUND for a company that does not exist or is not an id, without repeating it', async () => {
      expect(w.problem(await addDomain(owner(), UNKNOWN, { domain: 'acme.cl' }).expect(404))).toMatchObject({ code: 'COMPANY_NOT_FOUND', status: 404 });
      const res = await addDomain(owner(), encodeURIComponent('ada@example.test'), { domain: 'acme.cl' }).expect(404);
      expect(w.problem(res).code).toBe('COMPANY_NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });

    it('refuses everybody who is not a PLATFORM_ADMIN (403), a PRODUCT_ADMIN included, changing nothing', async () => {
      const id = await aCompany('Acme');
      for (const who of await notPlatformAdmins()) expect(w.problem(await addDomain(who, id, { domain: 'acme.cl' }).expect(403)).code).toBe('COMPANY_ADMINISTRATION_NOT_ALLOWED');
      expect((await storedCompany(id))?.['domains']).toEqual([]);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      const id = await aCompany('Acme');
      await addDomain(await w.customer(), id, { domain: 'acme.cl' }).expect(401);
      await addDomain(w.service(w.serviceKeyA), id, { domain: 'acme.cl' }).expect(401);
      await w.http.post(`/v1/companies/${id}/domains`).send({ domain: 'acme.cl' }).expect(401);
    });
  });

  // ADR-0092 §1: the domain added fills the gap of the contacts of that exact domain that have no company, after the relay runs, as the system.
  describe('linking the contacts of an added domain (ADR-0092 §1)', () => {
    const JANE = '00000000-0000-7000-8000-0000000d0a01';
    const JOHN = '00000000-0000-7000-8000-0000000d0a02';
    const TAKEN = '00000000-0000-7000-8000-0000000d0a03';
    const SUBDOMAIN = '00000000-0000-7000-8000-0000000d0a04';
    const changesOf = async (contactId: string) =>
      (await w.audit.listByAggregate('Contact', contactId)).filter((e) => e.eventType === 'contacts.contact-company-changed').map((e) => [e.facts, e.actor]);

    it('links the contacts of the domain without company once the relay runs, audited by ids with DOMAIN_ADDED and logged without an address', async () => {
      const other = await aCompany('Other', 'other.example.org');
      await storeContact(w.app, JANE, w.productA, 'jane.secret@domainlink.example.com');
      await storeContact(w.app, JOHN, null, 'JOHN.SECRET@DomainLink.example.com');
      await storeContact(w.app, TAKEN, w.productA, 'taken.secret@domainlink.example.com', other);
      await storeContact(w.app, SUBDOMAIN, w.productA, 'sub.secret@eu.domainlink.example.com');
      const acme = await aCompany('Acme');
      await addDomain(owner(), acme, { domain: 'domainlink.example.com' }).expect(204);
      expect(companyIdOf(await storedContact(JANE)), 'not inside the admin\'s request').toBeNull();

      await w.dispatcher.drain();

      expect(companyIdOf(await storedContact(JANE))).toBe(acme);
      expect(companyIdOf(await storedContact(JOHN))).toBe(acme);
      expect(companyIdOf(await storedContact(TAKEN))).toBe(other);
      expect(companyIdOf(await storedContact(SUBDOMAIN))).toBeNull();
      for (const id of [JANE, JOHN]) expect(await changesOf(id)).toEqual([[{ contactId: id, from: null, to: acme, reason: 'DOMAIN_ADDED' }, { type: 'SYSTEM', id: 'company-domain' }]]);
      expect(await changesOf(TAKEN)).toEqual([]);
      logs.expectLive();
      expect(logs.lines.some((line) => line.includes('contacts_linked_by_company_domain'))).toBe(true);
      expect(JSON.stringify([logs.lines, await w.connection.collection('outbox').find().toArray()])).not.toMatch(/secret/i);
    });

    it('links nobody when the domain left the company before the relay ran, and a later owner gets them', async () => {
      await storeContact(w.app, JANE, w.productA, 'jane.secret@domainlink.example.com');
      const acme = await aCompany('Acme');
      await addDomain(owner(), acme, { domain: 'domainlink.example.com' }).expect(204);
      await removeDomain(owner(), acme, 'domainlink.example.com').expect(204);
      const other = await aCompany('Other');
      await addDomain(owner(), other, { domain: 'domainlink.example.com' }).expect(204);

      await w.dispatcher.drain();

      expect(companyIdOf(await storedContact(JANE))).toBe(other);
      expect(await changesOf(JANE)).toEqual([[{ contactId: JANE, from: null, to: other, reason: 'DOMAIN_ADDED' }, { type: 'SYSTEM', id: 'company-domain' }]]);
    });
  });

  describe('removing a domain (PLATFORM_ADMIN)', () => {
    it('takes the domain out: 204 with no body, in any form it is typed, and audited with the company and the domain', async () => {
      const id = await aCompany('Acme', 'acme.example.com', 'acme.example.org');
      const res = await removeDomain(owner(), id, ' @ACME.example.com ').expect(204);
      expect(res.text).toBe('');
      expect((await storedCompany(id))?.['domains']).toEqual(['acme.example.org']);
      await w.dispatcher.drain();
      const entries = (await w.audit.listByAggregate('Company', id)).filter((e) => e.eventType === 'contacts.company-domain-removed');
      expect(entries.map((e) => [e.facts, e.actor])).toEqual([[{ companyId: id, domain: 'acme.example.com' }, { type: 'AGENT', id: w.root }]]);
    });

    it('is a no-op for a domain the company does not have: 204 and nothing is written', async () => {
      const id = await aCompany('Acme', 'acme.example.com');
      const outbox = await w.count('outbox');
      await removeDomain(owner(), id, 'other.example.com').expect(204);
      expect(await w.count('outbox')).toBe(outbox);
      expect((await storedCompany(id))?.['domains']).toEqual(['acme.example.com']);
    });

    it('frees the domain for another company, and no longer finds the company for a new customer of that domain', async () => {
      const first = await aCompany('Acme', 'shared.example.com');
      const second = await aCompany('Globex');
      expect(w.problem(await addDomain(owner(), second, { domain: 'shared.example.com' }).expect(409)).code).toBe('COMPANY_DOMAIN_TAKEN');
      await removeDomain(owner(), first, 'shared.example.com').expect(204);
      await addDomain(owner(), second, { domain: 'shared.example.com' }).expect(204);
      expect((await storedCompany(first))?.['domains']).toEqual([]);
      expect((await storedCompany(second))?.['domains']).toEqual(['shared.example.com']);
    });

    it('leaves a contact that was already linked in the company: the domain only found it, the link is the contact\'s own (ADR-0032)', async () => {
      const id = await aCompany('Acme', 'acme.example.com');
      const ticket = await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: 'Help', requester: { email: 'jane@acme.example.com', displayName: 'Jane' } }).expect(201);
      const before = await w.connection.collection('tickets').findOne({ _id: toBinary((ticket.body as { id: string }).id) });
      const contactId = fromBinary(before?.['contactId'] as never);
      expect(companyIdOf(await storedContact(contactId))).toBe(id); // resolved into the company by its domain
      await removeDomain(owner(), id, 'acme.example.com').expect(204);
      expect(companyIdOf(await storedContact(contactId))).toBe(id); // the domain only found the company: the link is the contact's own
      await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: 'Again', requester: { email: 'jane@acme.example.com' } }).expect(201);
      expect(companyIdOf(await storedContact(contactId))).toBe(id);
      await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: 'New person', requester: { email: 'new.person@acme.example.com', displayName: 'New' } }).expect(201);
      expect(companyIdOf(await w.connection.collection('contacts').findOne({ 'pii.email': 'new.person@acme.example.com' }))).toBeNull(); // a new address of the removed domain finds no company
    });

    it('finds the company by any spelling of its id', async () => {
      await storeCompany(w.app, LETTERED_COMPANY, 'Lettered');
      await addDomain(owner(), LETTERED_COMPANY, { domain: 'lettered.example.com' }).expect(204);
      await removeDomain(owner(), LETTERED_COMPANY.toUpperCase(), 'lettered.example.com').expect(204);
      expect((await storedCompany(LETTERED_COMPANY))?.['domains']).toEqual([]);
    });

    it('answers 404 COMPANY_NOT_FOUND for a company that does not exist or is not an id, without repeating it', async () => {
      expect(w.problem(await removeDomain(owner(), UNKNOWN, 'acme.cl').expect(404))).toMatchObject({ code: 'COMPANY_NOT_FOUND', status: 404 });
      const res = await removeDomain(owner(), encodeURIComponent('ada@example.test'), 'acme.cl').expect(404);
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });

    it('answers 422 INVALID_COMPANY_DATA, naming the field and never the value, for what is not a plain DNS name', async () => {
      const id = await aCompany('Acme', 'acme.example.com');
      const res = await removeDomain(owner(), id, 'jane@acme.example.com').expect(422);
      expect(w.problem(res).code).toBe('INVALID_COMPANY_DATA');
      expect(JSON.stringify(res.body)).not.toContain('jane@acme');
      expect((await storedCompany(id))?.['domains']).toEqual(['acme.example.com']);
    });

    it('refuses everybody who is not a PLATFORM_ADMIN (403), a PRODUCT_ADMIN included, changing nothing', async () => {
      const id = await aCompany('Acme', 'acme.example.com');
      for (const who of await notPlatformAdmins()) expect(w.problem(await removeDomain(who, id, 'acme.example.com').expect(403)).code).toBe('COMPANY_ADMINISTRATION_NOT_ALLOWED');
      expect((await storedCompany(id))?.['domains']).toEqual(['acme.example.com']);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      const id = await aCompany('Acme', 'acme.example.com');
      await removeDomain(await w.customer(), id, 'acme.example.com').expect(401);
      await removeDomain(w.service(w.serviceKeyA), id, 'acme.example.com').expect(401);
      await w.http.delete(`/v1/companies/${id}/domains/acme.example.com`).expect(401);
    });
  });

  describe('listing and reading the companies (PLATFORM_ADMIN, and PRODUCT_ADMIN to read)', () => {
    it('lists the registry newest first as the schema says, with the domains of each', async () => {
      const [a, b] = [await aCompany('Acme', 'acme.example.com', 'acme.cl'), await aCompany('Beta')];
      const res = await list(owner()).expect(200);
      expect(companyListSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({
        items: [
          { id: b, name: 'Beta', domains: [] },
          { id: a, name: 'Acme', domains: ['acme.example.com', 'acme.cl'] },
        ],
        nextCursor: null,
      });
    });

    it('answers an empty page for a registry with no company', async () => {
      expect((await list(owner()).expect(200)).body).toEqual({ items: [], nextCursor: null });
    });

    it('pages by cursor: each company once, in order, and no cursor after the last page', async () => {
      for (const name of ['A', 'B', 'C']) await aCompany(name);
      const first = (await list(owner(), '?limit=2').expect(200)).body as Page;
      expect(first.items.map((c) => c.name)).toEqual(['C', 'B']);
      const second = (await list(owner(), `?limit=2&cursor=${encodeURIComponent(first.nextCursor as string)}`).expect(200)).body as Page;
      expect(second.items.map((c) => c.name)).toEqual(['A']);
      expect(second.nextCursor).toBeNull();
    });

    it.each([
      ['a limit of zero', '?limit=0'],
      ['a limit over 100', '?limit=101'],
      ['a parameter nobody declared', '?name=acme'],
    ])('refuses %s with a 422 VALIDATION_FAILED', async (_, query) => {
      expect(w.problem(await list(owner(), query).expect(422))).toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    });

    it('refuses a cursor the API did not make with a 422 INVALID_LIST_QUERY, without repeating it', async () => {
      const res = await list(owner(), '?cursor=not-a-cursor').expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_LIST_QUERY', detail: 'Invalid list query: cursor' });
      expect(JSON.stringify(res.body)).not.toContain('not-a-cursor');
    });

    it('reads a company by its id, in any spelling, as the list tells it', async () => {
      await storeCompany(w.app, LETTERED_COMPANY, 'Lettered', ['lettered.example.com']);
      const res = await read(owner(), LETTERED_COMPANY.toUpperCase()).expect(200);
      expect(companySchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({ id: LETTERED_COMPANY, name: 'Lettered', domains: ['lettered.example.com'] });
      expect(((await list(owner()).expect(200)).body as Page).items.find((c) => c.id === LETTERED_COMPANY)).toEqual(res.body);
    });

    it('answers 404 COMPANY_NOT_FOUND for a company that does not exist or is not an id, without repeating it', async () => {
      expect(w.problem(await read(owner(), UNKNOWN).expect(404))).toMatchObject({ code: 'COMPANY_NOT_FOUND', status: 404 });
      const res = await read(owner(), encodeURIComponent('ada@example.test')).expect(404);
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });

    // ADR-0036, ADR-0038: any agent that holds a role in some product reads the registry; an agent with no role is refused before the store is asked.
    it('refuses an agent that holds no role anywhere (403), before it is known whether the company exists', async () => {
      const id = await aCompany('Acme');
      const who = await world.agentWithoutRole();
      expect(w.problem(await list(who).expect(403)).code).toBe('COMPANY_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await read(who, id).expect(403)).code).toBe('COMPANY_ADMINISTRATION_NOT_ALLOWED');
      expect((await read(who, UNKNOWN).expect(403)).status).toBe(403);
    });

    // The Problem names the role the registry asks of a reader: a role in ANY product (the registry has no product), not a role in a given one.
    it('names the role it asks of a reader in the Problem it answers: ANY_PRODUCT_ROLE, and nothing else', async () => {
      const id = await aCompany('Acme');
      const who = await world.agentWithoutRole();
      for (const res of [await list(who).expect(403), await read(who, id).expect(403)]) {
        const problem = w.problem(res);
        expect(problem.code).toBe('COMPANY_ADMINISTRATION_NOT_ALLOWED');
        expect(problem.detail).toBe('This action requires ANY_PRODUCT_ROLE');
        expect(JSON.stringify(res.body)).not.toMatch(/PRODUCT_MEMBER|PRODUCT_ADMIN|PLATFORM_ADMIN/);
      }
    });

    it('lets an agent with any role in any product list and read the companies, as a platform admin does (ADR-0038)', async () => {
      const [a, b] = [await aCompany('Acme', 'acme.example.com'), await aCompany('Beta')];
      for (const who of [await world.productAdminOf(w.productA), await world.productAdminOf(w.productB), w.agent(w.ada), w.agent(w.sam), w.agent(w.bob)]) {
        const res = await list(who).expect(200);
        expect(companyListSchema.parse(res.body)).toEqual(res.body);
        expect((res.body as Page).items.map((c) => c.id)).toEqual([b, a]);
        expect((await read(who, a.toUpperCase()).expect(200)).body).toEqual({ id: a, name: 'Acme', domains: ['acme.example.com'] });
        expect(w.problem(await read(who, UNKNOWN).expect(404))).toMatchObject({ code: 'COMPANY_NOT_FOUND', status: 404 });
      }
    });

    it('lets them read and nothing more: creating a company and adding a domain stay with the platform admins (ADR-0032)', async () => {
      const id = await aCompany('Acme');
      for (const who of [await world.productAdminOf(w.productA), w.agent(w.sam), w.agent(w.ada)]) {
        expect(w.problem(await create(who, { name: 'Gamma' }).expect(403)).code).toBe('COMPANY_ADMINISTRATION_NOT_ALLOWED');
        expect(w.problem(await addDomain(who, id, { domain: 'acme.cl' }).expect(403)).code).toBe('COMPANY_ADMINISTRATION_NOT_ALLOWED');
      }
      expect(((await list(owner()).expect(200)).body as Page).items).toEqual([{ id, name: 'Acme', domains: [] }]);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      const id = await aCompany('Acme');
      await list(await w.customer()).expect(401);
      await read(w.service(w.serviceKeyA), id).expect(401);
      await w.http.get('/v1/companies').expect(401);
      await w.http.get(`/v1/companies/${id}`).expect(401);
    });
  });
});
