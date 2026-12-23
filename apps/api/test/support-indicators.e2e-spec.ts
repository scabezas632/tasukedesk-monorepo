import { MIN_SUPPORT_INDICATORS_DATE, supportIndicatorsSchema, ticketOpenedSchema } from '@tasuke/contracts';
import type { SupportIndicators } from '@tasuke/contracts';
import type request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { CreateApiKey } from '../src/identity/application/create-api-key.js';
import { RevokeApiKey } from '../src/identity/application/revoke-api-key.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import type { Scope } from '../src/shared/kernel/actor-ref.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { expectOk } from './support/result.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import type { Headers } from './support/ticketing-world.js';
import { admin, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, ticketingWorld } from './support/ticketing-world.js';

// The world starts on 2036-06-01 at 12:00 UTC, 08:00 in the zone of its products (America/Santiago, UTC-4 in June).
const TODAY = '2036-06-01';
const TWO_DAYS_LATER = '2036-06-03';
const YESTERDAY = '2036-05-31';
const NO_RESOLUTIONS = { resolvedCount: 0, resolvedWithinTargetCount: 0 };

/**
 * The support indicators through the real wiring (ADR-0164): what the help desk, the specialists and another product do through the API becomes, once the day ends,
 * the counts that a server reads with an API key that holds `analytics:read`.
 */
describe('the support indicators through the app (ADR-0164)', () => {
  const w = ticketingWorld();
  let key: string;

  const keyOf = async (productId: string, scopes: Scope[]): Promise<string> => expectOk(await w.app.get(CreateApiKey).execute({ actor: admin, productId, label: 'Portal', scopes })).key;
  const read = (query = `date=${TODAY}`, headers = w.service(key)): request.Test => w.as(w.http.get(`/v1/support-indicators?${query}`), headers);
  const indicators = async (date = TODAY, headers = w.service(key)): Promise<SupportIndicators> => supportIndicatorsSchema.parse((await read(`date=${date}`, headers).expect(200)).body);
  const endTheDay = () => w.clock.advance({ minutes: 17 * 60 });

  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  /** The agent tokens of the world are issued once, at its start: a change made hours later carries one issued at the clock's now. */
  const agentNow = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const move = async (ticketId: string, category: string, productId = w.productA, agentId = w.ada): Promise<void> => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(productId)).unwrap().toSnapshot();
    const statusId = catalog.statuses.find((status) => status.category === category && (category !== 'OPEN' || status.syncRole === 'REOPEN'))?.id;
    await w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), await agentNow(agentId)).send({ statusId }).expect(200);
  };

  beforeEach(async () => {
    await Promise.all(['ticket_status_facts', 'ticket_dependency_facts', 'csat_survey_facts', 'escalations', 'ticket_dependencies'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.connection.collection('products').updateOne({ _id: toBinary(w.productB) }, { $set: { receivesInternalRequests: true } });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.ada) }, { $set: { email: 'ada.lovelace@org.example.com' } });
    key = await keyOf(w.productA, ['analytics:read']);
  });

  it('answers the counts of what happened in the day, and nothing of a ticket', async () => {
    const alone = await openTicket();
    const escalated = await openTicket();
    const requested = await openTicket();
    const [team] = await w.teamIdsOf(w.grace);
    const { escalationId } = (await w.as(w.http.post(`/v1/tickets/${escalated}/escalations`), w.agent(w.ada)).send({ teamId: team, reason: 'Duplicated charge', summary: 'Canary summary' }).expect(201)).body as { escalationId: string };
    const { id: dependent } = ticketOpenedSchema.parse(
      (await w.as(w.http.post(`/v1/tickets/${requested}/internal-requests`), w.agent(w.ada)).send({ targetProductId: w.productB, subject: 'VPN down', description: 'Since 9:00' }).expect(201)).body,
    );
    w.clock.advance({ minutes: 10 });
    await move(alone, 'OPEN');
    await move(alone, 'SOLVED');
    await w.as(w.http.post(`/v1/escalations/${escalationId}/take`), w.agent(w.grace)).send({}).expect(200);
    await w.as(w.http.post(`/v1/escalations/${escalationId}/resolve`), w.agent(w.grace)).send({ resolution: 'Refunded' }).expect(200);
    await move(dependent, 'OPEN', w.productB, w.bob);
    await move(dependent, 'SOLVED', w.productB, w.bob);
    await w.dispatcher.drain();
    endTheDay();

    const counts = await indicators();
    expect(counts).toMatchObject({
      productId: w.productA,
      date: TODAY,
      timeZone: 'America/Santiago',
      from: '2036-06-01T04:00:00.000Z',
      to: '2036-06-02T04:00:00.000Z',
      targetHours: 24,
      olderThanDays: 7,
      createdCount: 3,
      backlog: { openCount: 2, olderCount: 0 },
      helpDesk: { resolvedCount: 1, resolvedWithinTargetCount: 1 },
      escalations: { resolvedCount: 1, resolvedWithinTargetCount: 1 },
    });
    const row = { openedCount: 1, resolvedCount: 1, resolvedWithinTargetCount: 1, pendingCount: 0, waitingSeconds: 600 };
    expect(counts.internalRequests).toEqual({ ...row, byProduct: [{ productId: w.productB, name: 'Product BBB', ...row }] });
    const text = JSON.stringify(counts);
    for (const hidden of [SECRET_BODY, SECRET_EMAIL, SECRET_NAME, 'AAA-', 'BBB-', 'Duplicated charge', 'VPN down', alone, escalated, requested, dependent, w.ada]) expect(text, hidden).not.toContain(hidden);
  });

  it('keeps the resolution of a ticket that was closed after it', async () => {
    const ticketId = await openTicket();
    await move(ticketId, 'OPEN');
    await move(ticketId, 'SOLVED');
    await move(ticketId, 'CLOSED');
    await w.dispatcher.drain();
    endTheDay();
    expect(await indicators()).toMatchObject({ helpDesk: { resolvedCount: 1, resolvedWithinTargetCount: 1 }, backlog: { openCount: 0 } });
  });

  it('counts against the target and the age that the consumer asks for', async () => {
    const ticketId = await openTicket();
    await openTicket(); // still open when the later day ends
    w.clock.advance({ minutes: 90 });
    await move(ticketId, 'OPEN');
    await move(ticketId, 'SOLVED');
    await w.dispatcher.drain();
    w.clock.advance({ minutes: 3 * 24 * 60 });
    expect(supportIndicatorsSchema.parse((await read(`date=${TODAY}&targetHours=1`).expect(200)).body)).toMatchObject({ targetHours: 1, helpDesk: { resolvedCount: 1, resolvedWithinTargetCount: 0 } });
    expect(supportIndicatorsSchema.parse((await read(`date=${TODAY}&targetHours=2`).expect(200)).body)).toMatchObject({ targetHours: 2, helpDesk: { resolvedCount: 1, resolvedWithinTargetCount: 1 } });
    const later = supportIndicatorsSchema.parse((await read(`date=${TWO_DAYS_LATER}&olderThanDays=1`).expect(200)).body);
    expect(later).toMatchObject({ olderThanDays: 1, backlog: { openCount: 1, olderCount: 1 } });
    for (const query of ['targetHours=0', 'targetHours=x', 'olderThanDays=1.5']) expect(w.problem(await read(`date=${TODAY}&${query}`).expect(422)).code, query).toBe('VALIDATION_FAILED');
  });

  it('keeps a past day when a reopened ticket is linked to an escalation that was older than its resolution', async () => {
    const origin = await openTicket();
    const ticketId = await openTicket();
    const [team] = await w.teamIdsOf(w.grace);
    const { escalationId } = (await w.as(w.http.post(`/v1/tickets/${origin}/escalations`), w.agent(w.ada)).send({ teamId: team, reason: 'r', summary: 's' }).expect(201)).body as { escalationId: string };
    w.clock.advance({ minutes: 5 });
    await move(ticketId, 'OPEN');
    await move(ticketId, 'SOLVED');
    w.clock.advance({ minutes: 5 });
    await move(ticketId, 'OPEN');
    await w.as(w.http.post(`/v1/escalations/${escalationId}/tickets`), w.agent(w.ada)).send({ ticketId }).expect(200);
    await w.dispatcher.drain();
    endTheDay();
    expect((await indicators()).helpDesk).toEqual({ resolvedCount: 1, resolvedWithinTargetCount: 1 });
  });

  it('answers the product of the key alone, and zeros for a day before it had tickets', async () => {
    await openTicket();
    await w.dispatcher.drain();
    endTheDay();
    expect(await indicators(TODAY, w.service(await keyOf(w.productB, ['analytics:read'])))).toMatchObject({ productId: w.productB, createdCount: 0, backlog: { openCount: 0 } });
    expect(await indicators(YESTERDAY)).toMatchObject({ createdCount: 0, backlog: { openCount: 0 }, helpDesk: NO_RESOLUTIONS, escalations: NO_RESOLUTIONS });
  });

  it('refuses a day that has not ended, naming the field, and answers it from the instant it ends', async () => {
    expect(w.problem(await read().expect(422))).toMatchObject({ code: 'SUPPORT_DAY_NOT_FINISHED', status: 422, field: 'date' });
    w.clock.advance({ minutes: 16 * 60 });
    await read().expect(200);
  });

  it.each(['', 'date=2036-02-30', 'date=2036-6-1', 'date=2036-05-31T00:00:00.000Z', 'date=yesterday'])('refuses the query "%s" (422 VALIDATION_FAILED)', async (query) => {
    expect(w.problem(await read(query).expect(422)).code).toBe('VALIDATION_FAILED');
  });

  it('answers from the first day it takes, and refuses the ones out of any range without failing', async () => {
    expect(await indicators(MIN_SUPPORT_INDICATORS_DATE)).toMatchObject({ createdCount: 0 });
    for (const date of ['1999-12-31', '0001-01-01']) expect(w.problem(await read(`date=${date}`).expect(422)).code).toBe('VALIDATION_FAILED');
    expect(w.problem(await read('date=9999-12-31').expect(422)).code).toBe('SUPPORT_DAY_NOT_FINISHED');
  });

  describe('who reads them', () => {
    it('refuses a key without the scope (403 INSUFFICIENT_SCOPE)', async () => {
      const res = await read(`date=${YESTERDAY}`, w.service(await keyOf(w.productA, ['tickets:create', 'tickets:read']))).expect(403);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(w.problem(res).code).toBe('INSUFFICIENT_SCOPE');
    });

    it('refuses a revoked key (401)', async () => {
      const made = expectOk(await w.app.get(CreateApiKey).execute({ actor: admin, productId: w.productA, label: 'Old', scopes: ['analytics:read'] }));
      await read(`date=${YESTERDAY}`, w.service(made.key)).expect(200);
      expectOk(await w.app.get(RevokeApiKey).execute({ actor: admin, apiKeyId: made.apiKeyId }));
      await read(`date=${YESTERDAY}`, w.service(made.key)).expect(401);
    });

    it('refuses anything that is not a key: nobody, an agent, a customer, an unknown key and a browser (401)', async () => {
      const headers = [{}, w.agent(w.sam), await w.customer(), w.service(`${key}x`), { ...w.service(key), Origin: 'https://portal.example.com' }];
      for (const who of headers) expect(w.problem(await read(`date=${YESTERDAY}`, who as Record<string, string>).expect(401)).code).toBe('AUTHENTICATION_FAILED');
    });
  });
});
