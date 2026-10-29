import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { LETTERED_COMPANY, LETTERED_CONTACT, LETTERED_PRODUCT, storeCompany, storeContact, storeProduct } from './support/lettered-ids.js';
import { captureLogs } from './support/log-capture.js';
import { SECRET_EMAIL, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const CONTACT_A = '00000000-0000-7000-8000-0000000c0a01';
const CONTACT_B = '00000000-0000-7000-8000-0000000c0b01';
const CONTACT_BY_EMAIL = '00000000-0000-7000-8000-0000000c0e01';

/**
 * Linking a contact to a company through the real app (ADR-0032, docs/03 step 4): a PRODUCT_ADMIN of a product that KNOWS the contact (a token of the product identified them),
 * and nobody else: the platform admin without a membership included. The contact is "not found" for a product that does not know it, so an admin learns nothing about the
 * contacts of other products. The contact's address and name are personal data: this route reads and answers none of it, and no event, audit entry or log carries it.
 */
describe('linking a contact to a company through the app: PUT /v1/products/:productId/contacts/:contactId/company', () => {
  const world = configurationWorld();
  const { w } = world;
  const logs = captureLogs();

  beforeEach(async () => {
    logs.start();
    await storeContact(w.app, CONTACT_A, w.productA, SECRET_EMAIL);
    await storeContact(w.app, CONTACT_B, w.productB, 'other.person@acme.example.com');
    await storeContact(w.app, CONTACT_BY_EMAIL, null, 'mail.only@acme.example.com');
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const link = (who: Headers, productId: string, contactId: string, body: unknown) => w.as(w.http.put(`/v1/products/${productId}/contacts/${contactId}/company`), who).send(body as object);
  const company = async (name = 'Acme'): Promise<string> => ((await w.as(w.http.post('/v1/companies'), world.owner).send({ name }).expect(201)).body as { id: string }).id;
  const storedCompanyOf = async (contactId: string): Promise<string | null> => {
    const doc = await w.connection.collection('contacts').findOne({ _id: toBinary(contactId) });
    return doc?.['companyId'] === null || doc?.['companyId'] === undefined ? null : fromBinary(doc['companyId'] as never);
  };

  it('links the contact to the company: 204 with no body, and audited by ids and the reason of the route only, never the address or the name', async () => {
    const admin = await world.agentWith(w.productA, 'PRODUCT_ADMIN');
    const acme = await company();
    const res = await link(admin.headers, w.productA, CONTACT_A, { companyId: acme }).expect(204);
    expect(res.text).toBe('');
    expect(await storedCompanyOf(CONTACT_A)).toBe(acme);
    await w.dispatcher.drain();
    const entries = (await w.audit.listByAggregate('Contact', CONTACT_A)).filter((e) => e.eventType === 'contacts.contact-company-changed');
    expect(entries.map((e) => [e.facts, e.actor])).toEqual([[{ contactId: CONTACT_A, from: null, to: acme, reason: 'CONTACT_LINK' }, { type: 'AGENT', id: admin.id }]]);
    logs.expectLive();
    expect(JSON.stringify([entries, logs.lines, await w.connection.collection('outbox').find().toArray()])).not.toMatch(/Jane Doe|@acme|example\.com|Acme/);
  });

  it('unlinks with null, and linking what is already linked (or unlinking what has no company) writes nothing', async () => {
    const admin = await world.productAdminOf(w.productA);
    const acme = await company();
    await link(admin, w.productA, CONTACT_A, { companyId: acme }).expect(204);
    const outbox = await w.count('outbox');
    await link(admin, w.productA, CONTACT_A, { companyId: acme.toUpperCase() }).expect(204);
    expect(await w.count('outbox')).toBe(outbox);
    await link(admin, w.productA, CONTACT_A, { companyId: null }).expect(204);
    expect(await storedCompanyOf(CONTACT_A)).toBeNull();
    const afterUnlink = await w.count('outbox');
    await link(admin, w.productA, CONTACT_A, { companyId: null }).expect(204);
    expect(await w.count('outbox')).toBe(afterUnlink);
  });

  it('finds the product, the contact and the company by any spelling of their ids', async () => {
    await storeProduct(w.app, LETTERED_PRODUCT, 'LTR'); // ids with letters: their upper case is another text for the same id
    await storeContact(w.app, LETTERED_CONTACT, LETTERED_PRODUCT, 'lettered@acme.example.com');
    await storeCompany(w.app, LETTERED_COMPANY, 'Lettered');
    await link(await world.productAdminOf(LETTERED_PRODUCT), LETTERED_PRODUCT.toUpperCase(), LETTERED_CONTACT.toUpperCase(), { companyId: LETTERED_COMPANY.toUpperCase() }).expect(204);
    expect(await storedCompanyOf(LETTERED_CONTACT)).toBe(LETTERED_COMPANY);
  });

  it('answers 404 CONTACT_NOT_FOUND for a contact that does not exist, one the product does not know (another product\'s, or known by address only) and a value that is not an id, without repeating it', async () => {
    const admin = await world.productAdminOf(w.productA);
    const acme = await company();
    for (const contactId of [UNKNOWN, CONTACT_B, CONTACT_BY_EMAIL, encodeURIComponent('ada@example.test')]) {
      const res = await link(admin, w.productA, contactId, { companyId: acme }).expect(404);
      expect(w.problem(res)).toMatchObject({ code: 'CONTACT_NOT_FOUND', status: 404 });
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    }
    expect(await storedCompanyOf(CONTACT_B)).toBeNull();
    expect(await storedCompanyOf(CONTACT_BY_EMAIL)).toBeNull();
  });

  // ADR-0032 (update): a product also knows a contact that has at least one ticket in it, however the ticket was opened (here by the product's backend, with an API key).
  describe('a contact known by a ticket in the product', () => {
    const openTicketFor = async (key: string, email: string): Promise<void> => {
      await w.as(w.http.post('/v1/tickets'), w.service(key)).send({ body: 'Help with my invoice', requester: { email, displayName: 'Mail Only' } }).expect(201);
    };

    it('is linked to a company, and unlinked, by the PRODUCT_ADMIN of that product once the backend opened a ticket for them', async () => {
      const admin = await world.productAdminOf(w.productA);
      const acme = await company();
      expect(w.problem(await link(admin, w.productA, CONTACT_BY_EMAIL, { companyId: acme }).expect(404)).code).toBe('CONTACT_NOT_FOUND'); // no ticket yet
      await openTicketFor(w.serviceKeyA, 'mail.only@acme.example.com');
      await link(admin, w.productA, CONTACT_BY_EMAIL, { companyId: acme }).expect(204);
      expect(await storedCompanyOf(CONTACT_BY_EMAIL)).toBe(acme);
      await link(admin, w.productA, CONTACT_BY_EMAIL, { companyId: null }).expect(204);
      expect(await storedCompanyOf(CONTACT_BY_EMAIL)).toBeNull();
    });

    it('stays unknown to every other product: a ticket in A does not open the contact to the admin of B, nor a ticket in B to the admin of A', async () => {
      const acme = await company();
      await openTicketFor(w.serviceKeyB, 'mail.only@acme.example.com');
      expect(w.problem(await link(await world.productAdminOf(w.productA), w.productA, CONTACT_BY_EMAIL, { companyId: acme }).expect(404)).code).toBe('CONTACT_NOT_FOUND');
      await openTicketFor(w.serviceKeyA, 'mail.only@acme.example.com');
      const adminB = await world.productAdminOf(w.productB);
      expect(w.problem(await link(adminB, w.productA, CONTACT_BY_EMAIL, { companyId: acme }).expect(403)).code).toBe('CONTACT_ADMINISTRATION_NOT_ALLOWED');
      await link(adminB, w.productB, CONTACT_BY_EMAIL, { companyId: acme }).expect(204); // B knows them by its own ticket
      expect(await storedCompanyOf(CONTACT_BY_EMAIL)).toBe(acme);
    });

    it('still answers CONTACT_NOT_FOUND for a contact with no token of the product and no ticket in it, and reveals nothing of the tickets', async () => {
      const admin = await world.productAdminOf(w.productA);
      const acme = await company();
      await openTicketFor(w.serviceKeyA, 'someone.else@acme.example.com'); // a ticket of ANOTHER contact
      const res = await link(admin, w.productA, CONTACT_BY_EMAIL, { companyId: acme }).expect(404);
      expect(w.problem(res).code).toBe('CONTACT_NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toMatch(/someone\.else|mail\.only/);
    });
  });

  it('answers 404 COMPANY_NOT_FOUND for a company that does not exist, and changes nothing', async () => {
    const admin = await world.productAdminOf(w.productA);
    expect(w.problem(await link(admin, w.productA, CONTACT_A, { companyId: UNKNOWN }).expect(404))).toMatchObject({ code: 'COMPANY_NOT_FOUND', status: 404 });
    expect(await storedCompanyOf(CONTACT_A)).toBeNull();
  });

  it.each([
    ['no company', {}],
    ['a company that is not an id', { companyId: 'acme' }],
    ['an address in the body', { companyId: null, email: 'ada@example.test' }],
    ['a contact in the body', { companyId: null, contactId: UNKNOWN }],
  ])('refuses %s as a body (422 VALIDATION_FAILED), changing nothing', async (_, body) => {
    const res = await link(await world.productAdminOf(w.productA), w.productA, CONTACT_A, body).expect(422);
    expect(w.problem(res).code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    expect(await storedCompanyOf(CONTACT_A)).toBeNull();
  });

  it('refuses everybody who is not a PRODUCT_ADMIN of the product (403), the platform admin without a membership included, before it is known whether the contact exists', async () => {
    const acme = await company();
    for (const who of await world.notAdminsOfA()) {
      expect(w.problem(await link(who, w.productA, CONTACT_A, { companyId: acme }).expect(403)).code).toBe('CONTACT_ADMINISTRATION_NOT_ALLOWED');
      expect((await link(who, w.productA, UNKNOWN, { companyId: acme }).expect(403)).status).toBe(403);
    }
    expect(await storedCompanyOf(CONTACT_A)).toBeNull();
  });

  it('does not let the admin of another product reach the contact, by claiming the other product or by asking for their own', async () => {
    const acme = await company();
    const adminB = await world.productAdminOf(w.productB);
    expect(w.problem(await link(adminB, w.productA, CONTACT_A, { companyId: acme }).expect(403)).code).toBe('CONTACT_ADMINISTRATION_NOT_ALLOWED');
    expect(w.problem(await link(adminB, w.productB, CONTACT_A, { companyId: acme }).expect(404)).code).toBe('CONTACT_NOT_FOUND');
    expect(await storedCompanyOf(CONTACT_A)).toBeNull();
  });

  it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
    const acme = await company();
    await link(await w.customer(), w.productA, CONTACT_A, { companyId: acme }).expect(401);
    await link(w.service(w.serviceKeyA), w.productA, CONTACT_A, { companyId: acme }).expect(401);
    await w.http.put(`/v1/products/${w.productA}/contacts/${CONTACT_A}/company`).send({ companyId: acme }).expect(401);
  });
});
