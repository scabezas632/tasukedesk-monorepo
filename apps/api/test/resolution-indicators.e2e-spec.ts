import { resolutionIndicatorsSchema } from '@tasuke/contracts';
import type { ResolutionIndicators } from '@tasuke/contracts';
import type request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { CreateApiKey } from '../src/identity/application/create-api-key.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { Scope } from '../src/shared/kernel/actor-ref.js';
import { configurationWorld } from './support/configuration-world.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import type { Headers } from './support/ticketing-world.js';
import { admin, SECRET_BODY, SECRET_EMAIL, SECRET_NAME } from './support/ticketing-world.js';

// The world starts on 2036-06-01 at 12:00 UTC, 08:00 in the zone of its products (America/Santiago, UTC-4 in June).
const TODAY = '2036-06-01';
const TEN_DAYS_LATER = '2036-06-11';
const NOTHING = { resolvedCount: 0, sla: { onTimeCount: 0, breachedCount: 0 }, timeInStatus: [] };

/** The resolution indicators through the real wiring (ADR-0165): what is done through the API becomes, once the day ends, counts a server reads with a key. */
describe('the resolution indicators through the app (ADR-0165)', () => {
  const world = configurationWorld();
  const { w } = world;
  let key: string;
  let productAdmin: Headers;

  const keyOf = async (productId: string, scopes: Scope[]): Promise<string> => expectOk(await w.app.get(CreateApiKey).execute({ actor: admin, productId, label: 'Portal', scopes })).key;
  const read = (query = `date=${TODAY}`, headers = w.service(key)): request.Test => w.as(w.http.get(`/v1/resolution-indicators?${query}`), headers);
  const indicators = async (query = `date=${TODAY}`, headers = w.service(key)): Promise<ResolutionIndicators> => resolutionIndicatorsSchema.parse((await read(query, headers).expect(200)).body);
  const endTheDay = () => w.clock.advance({ minutes: 17 * 60 });

  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const agentNow = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const move = async (ticketId: string, category: string, extra: object = {}): Promise<void> => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const statusId = catalog.statuses.find((status) => status.category === category && (category !== 'OPEN' || status.syncRole === 'REOPEN'))?.id;
    await w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), await agentNow(w.ada)).send({ statusId, ...extra }).expect(200);
  };
  const solve = async (ticketId: string): Promise<void> => {
    await move(ticketId, 'OPEN');
    await move(ticketId, 'SOLVED');
  };
  const created = async (path: string, body: object): Promise<string> => ((await w.as(w.http.post(path), productAdmin).send(body).expect(201)).body as { id: string }).id;
  const tag = (name: string) => created(`/v1/products/${w.productA}/tags`, { name });
  const tagTicket = (ticketId: string, tagId: string) => w.as(w.http.post(`/v1/tickets/${ticketId}/tags`), w.agent(w.ada)).send({ add: [tagId], remove: [] }).expect(200);

  beforeEach(async () => {
    await Promise.all(['ticket_status_facts', 'ticket_dependency_facts', 'ticket_dependencies'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.connection.collection('products').updateOne({ _id: toBinary(w.productB) }, { $set: { receivesInternalRequests: true } });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.ada) }, { $set: { email: 'ada.lovelace@org.example.com' } });
    productAdmin = await world.productAdminOf(w.productA);
    key = await keyOf(w.productA, ['analytics:read']);
  });

  it('answers what was resolved in the day, by topic, against the SLA, and nothing of a ticket', async () => {
    const topicId = await created(`/v1/products/${w.productA}/topics`, { name: 'Invoices' });
    const classified = await openTicket();
    const plain = await openTicket();
    const discardedLater = await openTicket();
    await w.as(w.http.put(`/v1/tickets/${classified}/topic`), w.agent(w.ada)).send({ topicId }).expect(204);
    w.clock.advance({ minutes: 10 });
    await solve(classified);
    await solve(plain);
    await solve(discardedLater);
    await w.connection.collection('tickets').updateOne({ _id: toBinary(discardedLater) }, { $set: { state: 'DISCARDED' } });
    await w.dispatcher.drain();
    endTheDay();

    const counts = await indicators();
    // `solve` passes through OPEN in no time: the ticket counts in it all the same.
    const inStatus = (ticketCount: number) => [
      { category: 'NEW', ticketCount, seconds: ticketCount * 600 },
      { category: 'OPEN', ticketCount, seconds: 0 },
    ];
    const row = { resolvedCount: 1, sla: { onTimeCount: 1, breachedCount: 0 }, timeInStatus: inStatus(1) };
    expect(counts).toEqual({
      productId: w.productA,
      date: TODAY,
      timeZone: 'America/Santiago',
      from: '2036-06-01T04:00:00.000Z',
      to: '2036-06-02T04:00:00.000Z',
      total: { resolvedCount: 2, sla: { onTimeCount: 2, breachedCount: 0 }, timeInStatus: inStatus(2) },
      byTopic: [
        { topicId, name: 'Invoices', ...row },
        { topicId: null, name: null, ...row },
      ],
    });
    const text = JSON.stringify(counts);
    for (const hidden of [SECRET_BODY, SECRET_EMAIL, SECRET_NAME, 'AAA-', classified, plain, w.ada]) expect(text, hidden).not.toContain(hidden);
  });

  it('counts a breached clock, and neither for a ticket reopened before it breached', async () => {
    const late = await openTicket();
    const reopened = await openTicket();
    await solve(reopened);
    await move(reopened, 'OPEN');
    await w.dispatcher.drain();
    w.clock.advance({ minutes: 10 * 24 * 60 });
    await solve(late);
    await w.dispatcher.drain();
    w.clock.advance({ minutes: 24 * 60 });
    expect((await indicators(`date=${TEN_DAYS_LATER}`)).total).toMatchObject({ resolvedCount: 1, sla: { onTimeCount: 0, breachedCount: 1 } });
    expect((await indicators()).total).toMatchObject({ resolvedCount: 1, sla: { onTimeCount: 0, breachedCount: 0 } });
  });

  it('counts only the tickets with any of the tags asked for, one or several', async () => {
    const billing = await openTicket();
    const access = await openTicket();
    const untagged = await openTicket();
    await tagTicket(billing, await tag('Billing'));
    await tagTicket(access, await tag('Access'));
    for (const ticketId of [billing, access, untagged]) await solve(ticketId);
    await w.dispatcher.drain();
    endTheDay();
    expect((await indicators()).total.resolvedCount).toBe(3);
    expect((await indicators(`date=${TODAY}&tag=Billing`)).total.resolvedCount).toBe(1);
    expect((await indicators(`date=${TODAY}&tag=Billing&tag=Access`)).total.resolvedCount).toBe(2);
  });

  it('takes the name of a tag exactly, accents and case included, and keeps counting an archived one', async () => {
    const ticketId = await openTicket();
    const tagId = await tag('Migración');
    await tagTicket(ticketId, tagId);
    await w.as(w.http.post(`/v1/tags/${tagId}/archive`), productAdmin).expect(204);
    await solve(ticketId);
    await w.dispatcher.drain();
    endTheDay();

    const asked = (name: string) => `date=${TODAY}&tag=${encodeURIComponent(name)}`;
    expect((await indicators(asked('Migración'))).total.resolvedCount).toBe(1);
    for (const other of ['migración', 'Migracion', 'Migración'.normalize('NFD')]) expect(w.problem(await read(asked(other)).expect(422)).code, other).toBe('RESOLUTION_TAG_NOT_FOUND');
  });

  it('refuses a tag that is not one of the product (422 RESOLUTION_TAG_NOT_FOUND), without repeating it', async () => {
    endTheDay();
    const res = await read(`date=${TODAY}&tag=Canary`).expect(422);
    expect(w.problem(res)).toMatchObject({ code: 'RESOLUTION_TAG_NOT_FOUND', status: 422, field: 'tag' });
    expect(res.text.replace(/"instance":"[^"]*"/, '')).not.toContain('Canary');
  });

  it('leaves out the tickets with a request to the product named, opened after the day or not', async () => {
    const requested = await openTicket();
    const alone = await openTicket();
    await solve(alone);
    await w.as(w.http.post(`/v1/tickets/${requested}/internal-requests`), w.agent(w.ada)).send({ targetProductId: w.productB, subject: 'VPN down', description: 'Since 9:00' }).expect(201);
    await move(requested, 'OPEN');
    await move(requested, 'SOLVED', { confirmOpenDependencies: true });
    await w.dispatcher.drain();
    endTheDay();
    expect((await indicators()).total.resolvedCount).toBe(2);
    expect((await indicators(`date=${TODAY}&excludeRequestsTo=${w.productB}`)).total.resolvedCount).toBe(1);
    expect((await indicators(`date=${TODAY}&excludeRequestsTo=${w.productA}`)).total.resolvedCount).toBe(2);
  });

  it('answers the product of the key alone', async () => {
    await solve(await openTicket());
    await w.dispatcher.drain();
    endTheDay();
    expect(await indicators(`date=${TODAY}`, w.service(await keyOf(w.productB, ['analytics:read'])))).toMatchObject({ productId: w.productB, total: NOTHING, byTopic: [] });
  });

  it('refuses a day that has not ended and a query it cannot read (422)', async () => {
    expect(w.problem(await read().expect(422))).toMatchObject({ code: 'SUPPORT_DAY_NOT_FINISHED', field: 'date' });
    for (const query of ['', 'date=yesterday', `date=${TODAY}&excludeRequestsTo=x`, `date=${TODAY}&tag=`]) expect(w.problem(await read(query).expect(422)).code, query).toBe('VALIDATION_FAILED');
  });

  it('refuses a key without the scope (403) and anything that is not a key (401)', async () => {
    const res = await read(`date=${TODAY}`, w.service(await keyOf(w.productA, ['tickets:read']))).expect(403);
    expect(w.problem(res).code).toBe('INSUFFICIENT_SCOPE');
    for (const who of [{}, w.agent(w.sam), await w.customer()]) expect(w.problem(await read(`date=${TODAY}`, who).expect(401)).code).toBe('AUTHENTICATION_FAILED');
  });

  it('answers 404 for the key of a product that no longer exists', async () => {
    endTheDay();
    const gone = await keyOf(w.productB, ['analytics:read']);
    const product = await w.connection.collection('products').findOneAndDelete({ _id: toBinary(w.productB) });
    expect(w.problem(await read(`date=${TODAY}`, w.service(gone)).expect(404)).code).toBe('PRODUCT_NOT_FOUND');
    await w.connection.collection('products').insertOne(product as never);
  });
});
