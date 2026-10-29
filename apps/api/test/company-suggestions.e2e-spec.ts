import { companySuggestionListSchema, problemDetailsSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { ResolveContact } from '../src/contacts/application/resolve-contact.js';
import { fromBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { configurationWorld } from './support/configuration-world.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import type { Headers } from './support/ticketing-world.js';

const SYSTEM: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' };

/**
 * ADR-0092 §3, §5, §6 through the real app: the suggestions of companies by domain, kept by the recount consumer from the contacts' and companies' events, read and
 * decided only by the organization admin (TENANT_ADMIN; a PRODUCT_ADMIN reads the registry but gets a 403 here). A suggestion is a domain and a number: no contact,
 * no address; the decisions are audited by the id of the suggestion, never its domain, which is logged nowhere.
 */
describe('company suggestions through the app: /v1/company-suggestions', () => {
  const world = configurationWorld();
  const { w } = world;
  const logs = captureLogs();

  beforeEach(async () => {
    logs.start();
    await w.connection.collection('company_suggestions').deleteMany({});
  });

  const list = (who: Headers, query = '') => w.as(w.http.get(`/v1/company-suggestions${query}`), who);
  const dismiss = (who: Headers, domain: string) => w.as(w.http.post(`/v1/company-suggestions/${encodeURIComponent(domain)}/dismiss`), who);
  const restore = (who: Headers, domain: string) => w.as(w.http.post(`/v1/company-suggestions/${encodeURIComponent(domain)}/restore`), who);
  const owner = () => world.owner;
  const aContact = async (email: string): Promise<string> => expectOk(await w.app.get(ResolveContact).execute({ actor: SYSTEM, email, displayName: 'Secret Person' })).contactId;
  const aCompany = async (name: string): Promise<string> => ((await w.as(w.http.post('/v1/companies'), owner()).send({ name }).expect(201)).body as { id: string }).id;
  const addDomain = (companyId: string, domain: string) => w.as(w.http.post(`/v1/companies/${companyId}/domains`), owner()).send({ domain }).expect(204);
  const removeDomain = (companyId: string, domain: string) => w.as(w.http.delete(`/v1/companies/${companyId}/domains/${encodeURIComponent(domain)}`), owner()).expect(204);
  const suggested = async (query = ''): Promise<unknown[]> => companySuggestionListSchema.parse((await list(owner(), query).expect(200)).body).items;
  /** Everybody who is not the organization admin: a PRODUCT_ADMIN, a SUPERVISOR, an AGENT and the agent of another product. */
  const notOrganizationAdmins = async (): Promise<Headers[]> => [await world.productAdminOf(w.productA), w.agent(w.sam), w.agent(w.ada), w.agent(w.bob)];

  it('suggests the domains of contacts without company once the relay runs, the most contacts first; never a free provider nor a domain a company owns', async () => {
    for (const email of ['jane.secret@acme.example.com', 'john.secret@ACME.example.com', 'ann.secret@beta.example.com', 'joe.secret@gmail.com', 'eve.secret@owned.example.com']) await aContact(email);
    await addDomain(await aCompany('Owned'), 'owned.example.com');
    expect(await suggested(), 'not before the relay').toEqual([]);

    await w.dispatcher.drain();

    const body = (await list(owner()).expect(200)).body as unknown;
    expect(companySuggestionListSchema.parse(body)).toEqual({
      items: [{ domain: 'acme.example.com', contactCount: 2, dismissed: false }, { domain: 'beta.example.com', contactCount: 1, dismissed: false }],
      nextCursor: null,
    });
    expect(JSON.stringify(body)).not.toMatch(/secret|"id"/i);
  });

  it('drops a domain once a company takes it (its contacts are linked to it), and suggests it again with what is left once the company lets it go', async () => {
    await aContact('jane.secret@acme.example.com');
    await w.dispatcher.drain();
    const acme = await aCompany('Acme');
    await addDomain(acme, 'acme.example.com');
    await w.dispatcher.drain();
    expect(await suggested()).toEqual([]);

    await removeDomain(acme, 'acme.example.com');
    await aContact('new.secret@acme.example.com');
    await w.dispatcher.drain();
    expect(await suggested()).toEqual([{ domain: 'acme.example.com', contactCount: 1, dismissed: false }]); // jane stays linked to Acme (ADR-0032)
  });

  it('dismisses and restores a suggestion: 204, idempotent, seen apart while dismissed, and audited in the admin\'s name by its id, never its domain', async () => {
    await aContact('jane.secret@acme.example.com');
    await w.dispatcher.drain();
    await dismiss(owner(), 'ACME.example.com').expect(204);
    await dismiss(owner(), 'acme.example.com').expect(204);
    expect(await suggested()).toEqual([]);
    expect(await suggested('?includeDismissed=true')).toEqual([{ domain: 'acme.example.com', contactCount: 1, dismissed: true }]);

    await aContact('john.secret@acme.example.com');
    await w.dispatcher.drain();
    expect(await suggested(), 'more contacts do not bring it back').toEqual([]);

    await restore(owner(), 'acme.example.com').expect(204);
    await restore(owner(), 'acme.example.com').expect(204);
    expect(await suggested()).toEqual([{ domain: 'acme.example.com', contactCount: 2, dismissed: false }]);

    await w.dispatcher.drain();
    const row = await w.connection.collection('company_suggestions').findOne({ domain: 'acme.example.com' });
    const suggestionId = fromBinary(row?._id as unknown as Binary);
    const entries = await w.audit.listByAggregate('CompanySuggestion', suggestionId);
    expect(entries.map((e) => [e.eventType, e.actor.type])).toEqual([['contacts.company-suggestion-dismissed', 'AGENT'], ['contacts.company-suggestion-restored', 'AGENT']]);
    const outbox = await w.connection.collection('outbox').find({ aggregateType: 'CompanySuggestion' }).toArray();
    expect(JSON.stringify([entries, outbox])).not.toContain('acme');
    logs.expectLive();
    expect(logs.lines.join('\n')).not.toMatch(/acme\.example\.com|secret/i);
  });

  it('restores a dismissed suggestion whose contacts are gone by removing it: 204 and audited, then dismiss and restore answer 404 like for any domain', async () => {
    await aContact('jane.secret@acme.example.com');
    await w.dispatcher.drain();
    await dismiss(owner(), 'acme.example.com').expect(204);
    await addDomain(await aCompany('Acme'), 'acme.example.com'); // jane is linked to Acme: the dismissed row is kept at 0
    await w.dispatcher.drain();
    const row = await w.connection.collection('company_suggestions').findOne({ domain: 'acme.example.com' });
    expect(row).toMatchObject({ contactCount: 0, dismissed: true });
    const suggestionId = fromBinary(row?._id as unknown as Binary);

    await restore(owner(), 'acme.example.com').expect(204);

    expect(await w.connection.collection('company_suggestions').countDocuments({ domain: 'acme.example.com' }), 'no row is kept at 0 unless dismissed').toBe(0);
    expect(await suggested('?includeDismissed=true')).toEqual([]);
    for (const call of [dismiss, restore]) expect(problemDetailsSchema.parse((await call(owner(), 'acme.example.com').expect(404)).body).code).toBe('COMPANY_SUGGESTION_NOT_FOUND');
    await w.dispatcher.drain();
    const entries = await w.audit.listByAggregate('CompanySuggestion', suggestionId);
    expect(entries.map((e) => e.eventType)).toEqual(['contacts.company-suggestion-dismissed', 'contacts.company-suggestion-restored']);
  });

  it('answers 404 COMPANY_SUGGESTION_NOT_FOUND for a domain that is no suggestion (a free provider, an owned one, nothing), without repeating it', async () => {
    await aContact('joe.secret@gmail.com');
    await w.dispatcher.drain();
    for (const domain of ['gmail.com', 'nobody.example.com', 'not a domain']) {
      for (const call of [dismiss, restore]) {
        const response = await call(owner(), domain).expect(404);
        expect(response.headers['content-type']).toContain('application/problem+json');
        const problem = problemDetailsSchema.parse(response.body);
        expect(problem.code).toBe('COMPANY_SUGGESTION_NOT_FOUND');
        expect(problem.detail).not.toMatch(/gmail|nobody|not a domain/); // `instance` is the path, as on every route
      }
    }
  });

  it('refuses a cursor the API did not make with a 422 INVALID_LIST_QUERY', async () => {
    const response = await list(owner(), '?cursor=bm90LWEtY3Vyc29y').expect(422);
    expect(problemDetailsSchema.parse(response.body).code).toBe('INVALID_LIST_QUERY');
  });

  it('refuses everybody who is not the organization admin (403), a PRODUCT_ADMIN included, changing nothing', async () => {
    await aContact('jane.secret@acme.example.com');
    await w.dispatcher.drain();
    for (const who of await notOrganizationAdmins()) {
      expect(problemDetailsSchema.parse((await list(who).expect(403)).body).code).toBe('COMPANY_ADMINISTRATION_NOT_ALLOWED');
      await dismiss(who, 'acme.example.com').expect(403);
      await restore(who, 'acme.example.com').expect(403);
    }
    expect(await suggested()).toEqual([{ domain: 'acme.example.com', contactCount: 1, dismissed: false }]);
  });

  it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
    await list(await w.customer()).expect(401);
    await list(w.service(w.serviceKeyA)).expect(401);
    await w.http.get('/v1/company-suggestions').expect(401);
    await w.http.post('/v1/company-suggestions/acme.example.com/dismiss').expect(401);
  });
});
