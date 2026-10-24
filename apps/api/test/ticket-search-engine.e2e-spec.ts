import { problemDetailsSchema, ticketSearchEngineViewSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { SEARCH_ENGINE_CHOSEN } from '../src/ticketing/application/choose-ticket-search-engine.js';
import { TICKET_SEARCH_SETTINGS_COLLECTION } from '../src/ticketing/infrastructure/persistence/ticket-search-settings.schema.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { ticketingWorld } from './support/ticketing-world.js';

type Headers = Record<string, string>;

/**
 * ADR-0082 §2 through the real app: the organization administrator reads and chooses the engine its agents search tickets with, at `/v1/ticket-search/engine`, in both
 * install modes. The test store is MongoDB without Atlas Search (mongodb-memory-server), so Atlas is shown unavailable and refused.
 */
describe('the ticket search engine: /v1/ticket-search/engine', () => {
  const w = ticketingWorld();
  let admin: Headers;

  beforeEach(async () => {
    await w.connection.collection(TICKET_SEARCH_SETTINGS_COLLECTION).deleteMany({});
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.root) }, { $set: { tenantAdmin: true } }); // the organization administrator (platformAdmin in the panel)
    admin = w.agent(w.root);
  });

  const read = (who: Headers) => w.as(w.http.get('/v1/ticket-search/engine'), who);
  const choose = (who: Headers, body: object) => w.as(w.http.put('/v1/ticket-search/engine'), who).send(body);

  it('shows the text indexes while nobody chose, and Atlas Search unavailable on a MongoDB without it', async () => {
    const res = await read(admin).expect(200);
    expect(ticketSearchEngineViewSchema.parse(res.body)).toEqual(res.body);
    expect(res.body).toEqual({ engine: 'text', atlas: { available: false, status: 'missing' } });
  });

  it('refuses Atlas Search on a MongoDB without it with a 409, and keeps nothing', async () => {
    const res = await choose(admin, { engine: 'atlas' }).expect(409);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(res.body).code).toBe('SEARCH_ENGINE_UNAVAILABLE');
    expect(await w.count(TICKET_SEARCH_SETTINGS_COLLECTION)).toBe(0);
  });

  it('keeps a change of engine and records it for the audit trail with its author', async () => {
    await w.connection.collection(TICKET_SEARCH_SETTINGS_COLLECTION).insertOne({ tenantId: toBinary(TEST_TENANT_ID), engine: 'atlas', updatedAt: w.clock.now(), updatedBy: toBinary(w.root) }); // chosen when the store had it

    const res = await choose(admin, { engine: 'text' }).expect(200);
    expect(ticketSearchEngineViewSchema.parse(res.body)).toEqual({ engine: 'text', atlas: { available: false, status: 'missing' } });
    expect((await read(admin).expect(200)).body).toMatchObject({ engine: 'text' });

    await w.dispatcher.drain();
    const entries = await w.audit.listByAggregate('TicketSearchSettings', TEST_TENANT_ID);
    expect(entries.map((entry) => [entry.eventType, entry.actor])).toEqual([[SEARCH_ENGINE_CHOSEN, { type: 'AGENT', id: w.root }]]);
  });

  it('answers choosing the engine in force with its view and records nothing', async () => {
    expect((await choose(admin, { engine: 'text' }).expect(200)).body).toEqual({ engine: 'text', atlas: { available: false, status: 'missing' } });
    expect(await w.count('outbox', { type: SEARCH_ENGINE_CHOSEN })).toBe(0);
  });

  it.each([
    ['an agent', () => w.ada],
    ['a supervisor', () => w.sam],
  ])('is refused to %s with a 403: only the organization administrator', async (_, who) => {
    expect(problemDetailsSchema.parse((await read(w.agent(who())).expect(403)).body).code).toBe('INSUFFICIENT_ROLE');
    expect(problemDetailsSchema.parse((await choose(w.agent(who()), { engine: 'text' }).expect(403)).body).code).toBe('INSUFFICIENT_ROLE');
  });

  it('answers a customer, a key and no credentials with a 401', async () => {
    await read(await w.customer()).expect(401);
    await read(w.service(w.serviceKeyA)).expect(401);
    await w.http.get('/v1/ticket-search/engine').expect(401);
    await w.http.put('/v1/ticket-search/engine').send({ engine: 'text' }).expect(401);
  });

  it.each([
    ['an engine it does not know', { engine: 'elastic' }],
    ['a field nobody declared', { engine: 'text', indexName: 'other' }],
  ])('refuses %s with a 422', async (_, body) => {
    expect(problemDetailsSchema.parse((await choose(admin, body).expect(422)).body).code).toBe('VALIDATION_FAILED');
  });
});
