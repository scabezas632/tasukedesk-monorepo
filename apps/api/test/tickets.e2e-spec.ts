import { ticketViewSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { AddTopic } from '../src/products/application/add-topic.js';
import { CreateApiKey } from '../src/identity/application/create-api-key.js';
import { API_KEY_HEADER } from '../src/identity/infrastructure/http/api-key.header.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { admin, adminOf, JOHN, SECRET_BODY, SECRET_EMAIL, SECRET_EXTERNAL, SECRET_NAME, SECRET_NOTE, START, ticketingWorld, UNKNOWN } from './support/ticketing-world.js';
import { expectOk } from './support/result.js';
import { excerptOf } from '../src/ticketing/domain/ticket.js';

/** Opening and reading tickets through the real app (docs/04, ADR-0016, ADR-0018, ADR-0025): the guards, the problems and the allowlists. */
describe('tickets through the app: open and read', () => {
  const w = ticketingWorld();

  const openAsService = (extra: Record<string, unknown> = {}, key = w.serviceKeyA) =>
    w.as(w.http.post('/v1/tickets'), w.service(key)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME }, ...extra });
  const openAsCustomer = (headers: Record<string, string>, extra: Record<string, unknown> = {}) => w.as(w.http.post('/v1/tickets'), headers).send({ body: SECRET_BODY, ...extra });

  describe('POST /v1/tickets from a product backend with an API key', () => {
    it('opens a ticket: 201 with its id and number, owned by the help desk, with the request as its first PUBLIC message', async () => {
      const res = await openAsService({ externalId: SECRET_EXTERNAL }).expect(201);
      expect(res.body).toEqual({ id: expect.any(String), number: 'AAA-1' });
      expect(await w.stored(res.body.id as string)).toMatchObject({ number: 'AAA-1', source: 'API', priority: 'NORMAL', messageCount: 1, externalId: SECRET_EXTERNAL, ownerTeamId: toBinary(w.helpDeskA) });
      expect(await w.count('messages', { visibility: 'PUBLIC' })).toBe(1);
      expect(await w.count('contacts')).toBe(1); // the contact the caller named, found or created
    });

    it('answers 200 with the same ticket when the same request comes again (idempotent by externalId), writing nothing', async () => {
      const first = await openAsService({ externalId: SECRET_EXTERNAL }).expect(201);
      const written = [await w.count('tickets'), await w.count('messages'), await w.count('outbox'), await w.count('counters', { seq: 1 })];
      const again = await openAsService({ externalId: SECRET_EXTERNAL }).expect(200);
      expect(again.body).toEqual(first.body);
      expect([await w.count('tickets'), await w.count('messages'), await w.count('outbox'), await w.count('counters', { seq: 1 })]).toEqual(written);
    });

    it('keeps the key of intake apart per product: the same externalId from the backend of another product is another ticket', async () => {
      const a = await openAsService({ externalId: 'shared-17' }).expect(201);
      const b = await openAsService({ externalId: 'shared-17' }, w.serviceKeyB).expect(201);
      expect(b.body).toEqual({ id: expect.any(String), number: 'BBB-1' });
      expect(b.body).not.toEqual(a.body);
    });

    it('takes the product from the key: a body that names a product, a source, a status or a priority is refused, not ignored', async () => {
      for (const extra of [{ productId: w.productB }, { source: 'WEB' }, { statusId: UNKNOWN }, { priority: 'URGENT' }]) {
        expect(w.problem(await openAsService(extra).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
      }
      expect(await w.count('tickets')).toBe(0);
    });

    it('needs the scope tickets:create (403), a credential (401) and a key that exists', async () => {
      expect(w.problem(await openAsService({}, w.readOnlyKeyA).expect(403)).code).toBe('INSUFFICIENT_SCOPE');
      const none = await w.http.post('/v1/tickets').send({ body: 'x' }).expect(401); // no credentials at all: the customer path asks for a bearer token
      expect(none.headers['www-authenticate']).toBe('Bearer');
      const garbage = await openAsService({}, 'tsk_0000000000000000_garbage').expect(401);
      expect(garbage.headers['www-authenticate']).toBe('ApiKey');
      expect(await w.count('tickets')).toBe(0);
    });

    it('refuses a key that is sent from a browser even when it is valid (an Origin header), and an agent token in the key header', async () => {
      await openAsService().set('Origin', 'https://evil.example.test').expect(401);
      await w.http.post('/v1/tickets').set(API_KEY_HEADER, w.agent(w.ada)['Authorization'] as string).send({ body: 'x', requester: { email: SECRET_EMAIL } }).expect(401);
    });

    it('needs to know who it is for: no requester is a problem about the contact, and an address that is not one is too', async () => {
      expect(w.problem(await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: 'x' }).expect(422)).code).toBe('INVALID_TICKET_DATA');
      expect(w.problem(await openAsService({ requester: { email: 'jane' } }).expect(422)).code).toBe('INVALID_TICKET_DATA');
    });

    it('refuses a product that takes no tickets with a domain error (ADR-0020), spending no number', async () => {
      const emptyKey = expectOk(await w.app.get(CreateApiKey).execute({ actor: admin, productId: w.productEmpty, label: 'Backend C', scopes: ['tickets:create'] })).key;
      expect(w.problem(await openAsService({}, emptyKey).expect(409)).code).toBe('PRODUCT_NOT_ACCEPTING_TICKETS');
      expect(await w.count('counters')).toBe(0);
    });

    it('takes a topic that is active in the product, and refuses one that is not (an unknown one, or one of another product)', async () => {
      const { topicId } = expectOk(await w.app.get(AddTopic).execute({ actor: adminOf(w.productA), productId: w.productA, name: 'Facturación' }));
      const other = expectOk(await w.app.get(AddTopic).execute({ actor: adminOf(w.productB), productId: w.productB, name: 'Acceso' })).topicId;
      const ok = await openAsService({ topicId }).expect(201);
      expect(await w.stored(ok.body.id as string)).toMatchObject({ topicId: toBinary(topicId) });
      expect(w.problem(await openAsService({ topicId: other }).expect(422)).code).toBe('TOPIC_NOT_AVAILABLE');
      expect(w.problem(await openAsService({ topicId: UNKNOWN }).expect(422)).code).toBe('TOPIC_NOT_AVAILABLE');
    });

    it('answers a validation problem that points at the field and never echoes what was sent', async () => {
      const res = await openAsService({ body: '', requester: { email: SECRET_EMAIL, phone: '+56 9 8765 4321' } }).expect(422);
      expect(w.problem(res).code).toBe('VALIDATION_FAILED');
      expect(JSON.stringify(res.body)).not.toMatch(/canary|4242|8765|56 9/i);
    });
  });

  describe('POST /v1/tickets from a customer through the widget', () => {
    it('opens a ticket for the contact their token identifies, source WEB, without a requester', async () => {
      const res = await openAsCustomer(await w.customer()).expect(201);
      expect(res.body).toEqual({ id: expect.any(String), number: 'AAA-1' });
      expect(await w.stored(res.body.id as string)).toMatchObject({ source: 'WEB', productId: toBinary(w.productA) });
    });

    it('opens it in the product of the token and ignores a requester sent along: the token says who they are', async () => {
      const res = await openAsCustomer(await w.customer(), { requester: { email: 'someone.else@example.test' } }).expect(201);
      expect(JSON.stringify(await w.stored(res.body.id as string))).not.toContain('someone.else');
    });

    it('is refused with a token of another product for the product it names, an agent token and a token of another audience (golden rule 10)', async () => {
      await w.as(w.http.post('/v1/tickets'), await w.customer({}, w.productA, 'B')).send({ body: 'x' }).expect(401); // B's token, A's product key
      await w.as(w.http.post('/v1/tickets'), { ...w.agent(w.ada), 'product-key': w.productA }).send({ body: 'x' }).expect(401);
      await w.as(w.http.post('/v1/tickets'), await w.customer({ aud: 'tasuke-agent' })).send({ body: 'x' }).expect(401);
      expect(await w.count('tickets')).toBe(0);
    });

    it('does not hand a customer the ticket another customer opened with the same externalId', async () => {
      const mine = await openAsCustomer(await w.customer(), { externalId: 'ext-1' }).expect(201);
      const mineAgain = await openAsCustomer(await w.customer(), { externalId: 'ext-1' }).expect(200);
      expect(mineAgain.body).toEqual(mine.body);
      const theirs = await openAsCustomer(await w.customer(JOHN), { externalId: 'ext-1' }).expect(409);
      expect(w.problem(theirs).code).toBe('TICKET_ALREADY_EXISTS');
      expect(JSON.stringify(theirs.body)).not.toContain(mine.body.id as string);
    });
  });

  // ADR-0118 §8: the widget sends where the ticket was opened and the customer's technical data; the API keeps the page without its query or fragment, only
  // from an origin the widget allows (ADR-0044), never refuses the ticket for it, and shows it to agents only (golden rule 7).
  describe('the system context of a ticket opened through the widget (ADR-0118 §8)', () => {
    const APP = 'https://app.obrapro.example.com';
    const systemContext = { sourcePage: { url: `${APP}/obras/12/planos?token=s3cr3t-canary#detalle`, title: 'Planos de la obra' }, browser: 'Chrome 131', os: 'Windows', viewport: { width: 1280, height: 720 }, language: 'es-CL', widgetVersion: '0.11.0' };
    const kept = { ...systemContext, sourcePage: { url: `${APP}/obras/12/planos`, title: 'Planos de la obra' } };

    it('keeps the page from an allowed origin without its query string or fragment, and shows it to an agent in the ticket', async () => {
      await w.allowOrigins(w.productA, [APP]);
      const res = await openAsCustomer(await w.customer(), { systemContext }).set('Origin', APP).expect(201);
      const ticketId = res.body.id as string;
      const view = await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200);
      expect(ticketViewSchema.parse(view.body)).toEqual(view.body);
      expect(view.body).toMatchObject({ viewer: 'AGENT', systemContext: kept });
      const stored = JSON.stringify(await w.stored(ticketId));
      expect(stored).not.toContain('s3cr3t-canary');
      expect(stored).not.toContain('detalle');
      // Golden rule 7: no event (and so no integration fed by one) carries any of it.
      expect(await w.count('outbox', { 'payload.systemContext': { $exists: true } })).toBe(0);
      expect(await w.count('outbox', { type: 'ticketing.ticket-opened', 'payload.ticketId': ticketId })).toBe(1);
    });

    it('drops a page whose origin the product does not allow, keeps the rest, and still opens the ticket (201)', async () => {
      await w.allowOrigins(w.productA, [APP]);
      const elsewhere = { ...systemContext, sourcePage: { url: 'https://evil.example.test/phish', title: 'Otra' } };
      const res = await openAsCustomer(await w.customer(), { systemContext: elsewhere }).set('Origin', APP).expect(201);
      const view = await w.as(w.http.get(`/v1/tickets/${res.body.id as string}`), w.agent(w.ada)).expect(200);
      expect(view.body.systemContext).toEqual({ ...kept, sourcePage: null });
    });

    it('never tells the customer: their ticket carries no system context', async () => {
      await w.allowOrigins(w.productA, [APP]);
      const res = await openAsCustomer(await w.customer(), { systemContext }).set('Origin', APP).expect(201);
      const mine = await w.as(w.http.get(`/v1/tickets/${res.body.id as string}`), await w.customer()).set('Origin', APP).expect(200);
      expect(mine.body.viewer).toBe('CONTACT');
      expect(mine.body).not.toHaveProperty('systemContext');
      for (const value of ['obras', 'Chrome 131', 'es-CL', 'Planos de la obra']) expect(JSON.stringify(mine.body), value).not.toContain(value);
    });

    it('answers null to an agent for a ticket opened without one', async () => {
      const res = await openAsService().expect(201);
      const view = await w.as(w.http.get(`/v1/tickets/${res.body.id as string}`), w.agent(w.ada)).expect(200);
      expect(view.body.systemContext).toBeNull();
    });
  });

  describe('GET /v1/tickets/:id', () => {
    const open = async () => {
      const ticketId = ((await openAsCustomer(await w.customer(), { externalId: SECRET_EXTERNAL }).expect(201)).body as { id: string }).id;
      await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE }).expect(201);
      w.clock.advance({ minutes: 5 });
      await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'Any news?' }).expect(201);
      return ticketId;
    };

    it('shows the customer who owns it their ticket and ONLY its PUBLIC messages, and nothing else', async () => {
      const ticketId = await open();
      const res = await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200);
      expect(ticketViewSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({
        viewer: 'CONTACT',
        id: ticketId,
        number: 'AAA-1',
        createdAt: START.toISOString(),
        subject: excerptOf(SECRET_BODY), // opened without a subject: their own first words (ADR-0043)
        statusCategory: 'NEW',
        messages: [
          { id: expect.any(String), author: 'CUSTOMER', body: SECRET_BODY, bodyFormat: 'PLAIN', createdAt: START.toISOString(), attachments: [] },
          { id: expect.any(String), author: 'CUSTOMER', body: 'Any news?', bodyFormat: 'PLAIN', createdAt: new Date(START.getTime() + 300_000).toISOString(), attachments: [] },
        ],
        customFields: [], // ADR-0118 §10: the values they may edit; none here
        editableCustomFields: [], // and the fields they may edit; the product has none
      });
      const text = JSON.stringify(res.body);
      for (const leaked of [SECRET_NOTE, 'INTERNAL', 'messageCount', 'assignee', 'ownerTeam', SECRET_EXTERNAL, SECRET_EMAIL]) expect(text).not.toContain(leaked);
    });

    it.each([
      ['an AGENT of the owner team', () => w.ada],
      ['a SUPERVISOR who is in no team (they see every team of the product)', () => w.sam],
    ])('shows %s the ticket, its status category and every message, the note included, and no address', async (_, who) => {
      const ticketId = await open();
      const res = await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(who())).expect(200);
      expect(ticketViewSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toMatchObject({ viewer: 'AGENT', id: ticketId, number: 'AAA-1', productId: w.productA, statusCategory: 'NEW', source: 'WEB', priority: 'NORMAL', messageCount: 3, discard: null });
      expect((res.body.messages as Array<{ visibility: string; body: string }>).map((m) => [m.visibility, m.body])).toEqual([['PUBLIC', SECRET_BODY], ['INTERNAL', SECRET_NOTE], ['PUBLIC', 'Any news?']]);
      expect(JSON.stringify(res.body)).not.toContain(SECRET_EMAIL);
    });

    it('tells everybody else that the ticket does not exist: another customer, a platform admin without a membership, an agent of another product', async () => {
      const ticketId = await open();
      const url = `/v1/tickets/${ticketId}`;
      const attempts: Array<[string, Record<string, string>]> = [
        ['another customer', await w.customer(JOHN)],
        ['a platform admin without a membership', w.agent(w.root)],
        ['an agent of another product', w.agent(w.bob)],
      ];
      for (const [who, headers] of attempts) expect(w.problem(await w.as(w.http.get(url), headers).expect(404)).code, who).toBe('TICKET_NOT_FOUND');
      await w.as(w.http.get(url), w.service(w.serviceKeyA)).expect(401); // a key is not a bearer token: this route is for customers and agents
    });

    it('answers 404 for an unknown ticket and for an id that is not one, and 401 for a customer of another product or no credentials', async () => {
      const ticketId = await open();
      await w.as(w.http.get(`/v1/tickets/${UNKNOWN}`), w.agent(w.ada)).expect(404);
      await w.as(w.http.get('/v1/tickets/AAA-1'), w.agent(w.ada)).expect(404);
      await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer({}, w.productB)).expect(401);
      await w.http.get(`/v1/tickets/${ticketId}`).expect(401);
    });

    it('refuses an agent token that comes with a product key (the two kinds of token are never interchangeable)', async () => {
      const ticketId = await open();
      await w.as(w.http.get(`/v1/tickets/${ticketId}`), { ...w.agent(w.ada), 'product-key': w.productA }).expect(401);
    });
  });
});
