import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { ticketTimeInStatusSchema, timeInStatusMetricsSchema } from '@tasuke/contracts';
import type { TicketTimeInStatus } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { ConfigureTimeInStatusReport } from '../src/products/application/configure-time-in-status-report.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { MAX_TIME_IN_STATUS_FACTS } from '../src/analytics/application/get-time-in-status-metrics.js';
import { TICKET_STATUS_FACTS_COLLECTION } from '../src/analytics/infrastructure/persistence/ticket-status-fact.schema.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { expectOk } from './support/result.js';
import { BusinessCalendar } from '../src/shared/kernel/business-calendar.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { admin, adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, SECRET_NOTE, ticketingWorld, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const HOUR = 3600;

/**
 * The time in each status of a ticket through the real app (ADR-0114): the projection of the ticketing events and the ticket view read at request time. A fake
 * clock drives every instant and the dispatcher is drained by hand, so the figures are exact.
 */
describe('the time in status of a ticket through the app: GET /v1/tickets/:ticketId/time-in-status', () => {
  const w = ticketingWorld();
  const calendar = BusinessCalendar.defaultIn('America/Santiago').unwrap(); // the timezone `CreateProduct` gets in the world

  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const statuses = async () => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    return { IN_PROGRESS: catalog.statuses.find((s) => s.syncRole === 'REOPEN')?.id as string, SOLVED: catalog.statuses.find((s) => s.category === 'SOLVED')?.id as string };
  };
  /** The world's agent tokens are issued once, at the start of the test; the figures here need hours to pass, so each request carries a token issued at the clock's now. */
  const agent = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const transition = async (ticketId: string, statusId: string) => w.as(w.http.post(`/v1/tickets/${ticketId}/transitions`), await agent(w.ada)).send({ statusId }).expect(200);
  const view = async (ticketId: string, who: Promise<Headers> | Headers, status: number) => w.as(w.http.get(`/v1/tickets/${ticketId}/time-in-status`), await who).expect(status);
  const read = async (ticketId: string, who = agent(w.ada)): Promise<TicketTimeInStatus> => {
    await w.dispatcher.drain();
    return ticketTimeInStatusSchema.parse((await view(ticketId, who, 200)).body);
  };
  const businessSeconds = (from: string, to: string): number => Math.floor(Math.round(calendar.businessMinutesBetween(new Date(from), new Date(to)) * 60_000) / 1000);

  beforeEach(async () => {
    await w.dispatcher.drain();
  });

  it('follows a ticket open -> in progress -> solved: the intervals in order with their names, the open one up to now, the totals in both units', async () => {
    const status = await statuses();
    const ticketId = await openTicket();
    w.clock.advance({ minutes: 60 });
    await transition(ticketId, status.IN_PROGRESS);
    w.clock.advance({ minutes: 120 });
    await transition(ticketId, status.SOLVED);
    w.clock.advance({ minutes: 180 });

    const result = await read(ticketId);
    expect(result).toMatchObject({ ticketId, measurement: 'MEASURED', origin: null });
    expect(result.intervals.map((i) => [i.kind, i.statusName, i.statusCategory, i.seconds, i.exitedAt === null])).toEqual([
      ['STATUS', 'Nuevo', 'NEW', HOUR, false],
      ['STATUS', 'En progreso', 'OPEN', 2 * HOUR, false],
      ['STATUS', 'Resuelto', 'SOLVED', 3 * HOUR, true],
    ]);
    const [first, second] = result.intervals;
    expect(first?.exitedAt).toBe(second?.enteredAt);
    expect(result.totals.map((t) => [t.statusName, t.seconds])).toEqual([['Nuevo', HOUR], ['En progreso', 2 * HOUR], ['Resuelto', 3 * HOUR]]);
    // Business hours come from the calendar of the product at read time, for every product interval.
    for (const interval of result.intervals) {
      expect(interval.businessSeconds).toBe(businessSeconds(interval.enteredAt, interval.exitedAt ?? w.clock.now().toISOString()));
    }
    expect(result.totals.map((t) => t.businessSeconds)).toEqual(result.intervals.map((i) => i.businessSeconds));
  });

  it('is the same view of the same ticket for any agent who may read it, whatever their role (ADR-0063), and answers 404 to the one who may not, as reading the ticket does', async () => {
    const ticketId = await openTicket();
    await read(ticketId, agent(w.ada));
    await read(ticketId, agent(w.grace)); // an AGENT of another team of the product reads it (ADR-0063 §1)
    await read(ticketId, agent(w.sam));

    const refused = await view(ticketId, agent(w.bob), 404);
    const reading = await w.as(w.http.get(`/v1/tickets/${ticketId}`), await agent(w.bob)).expect(404);
    expect(w.problem(refused).code).toBe(w.problem(reading).code);
    expect(w.problem(await view(UNKNOWN, agent(w.ada), 404)).code).toBe(w.problem(reading).code);
    expect(w.problem(await view('not-an-id', agent(w.ada), 404)).code).toBe(w.problem(reading).code);
  });

  it('refuses a customer token and no credentials at the door', async () => {
    const ticketId = await openTicket();
    await view(ticketId, w.customer(), 401);
    await w.http.get(`/v1/tickets/${ticketId}/time-in-status`).expect(401);
  });

  it('shows the direct origin of a moved ticket to an agent with no role in the origin product, with its restricted fields only (decisions 9 and 14)', async () => {
    const ticketId = await openTicket();
    w.clock.advance({ minutes: 60 });
    await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), await agent(w.ada)).send({ body: SECRET_NOTE }).expect(201);
    const moved = await w.as(w.http.post(`/v1/tickets/${ticketId}/product-move`), await agent(w.ada)).send({ productId: w.productB, reason: 'Wrong product' }).expect(200);
    const { toTicketId } = moved.body as { toTicketId: string };
    w.clock.advance({ minutes: 30 });

    const destination = await read(toTicketId, agent(w.bob));
    expect(destination.origin).toMatchObject({ kind: 'MOVE', ticketId, number: 'AAA-1', productId: w.productA, productName: 'Product AAA' });
    expect(destination.intervals.map((i) => [i.statusName, i.seconds])).toEqual([['Nuevo', 30 * 60]]); // no origin time in its own intervals
    const origin = destination.origin;
    expect(origin?.intervals.map((i) => [i.kind, i.statusName, i.seconds])).toEqual([['STATUS', 'Nuevo', HOUR], ['DISCARDED', null, null]]);
    expect(Object.keys(origin ?? {}).sort()).toEqual(['intervals', 'kind', 'number', 'productId', 'productName', 'ticketId']);

    // Golden rule 7: nothing of the conversation or the customer rides along.
    const text = JSON.stringify(destination);
    for (const secret of [SECRET_BODY, SECRET_NOTE, SECRET_EMAIL, SECRET_NAME, 'Wrong product']) expect(text, secret).not.toContain(secret);

    // The origin ticket and its own view keep the normal rule: the same agent has no role in product A.
    await w.as(w.http.get(`/v1/tickets/${ticketId}`), await agent(w.bob)).expect(404);
    await view(ticketId, agent(w.bob), 404);
    // The origin's agent reads the origin view, closed by the MOVED discard, and the destination's own is not hers.
    const own = await read(ticketId, agent(w.ada));
    expect(own.intervals.at(-1)).toMatchObject({ kind: 'DISCARDED', statusId: null });
    expect(own.origin).toBeNull();
    await view(toTicketId, agent(w.ada), 404);
  });

  it('answers PENDING with no intervals before the projection has seen the ticket', async () => {
    const ticketId = await openTicket();
    const res = await view(ticketId, agent(w.ada), 200); // no drain: the outbox has not been dispatched
    expect(ticketTimeInStatusSchema.parse(res.body)).toEqual({ ticketId, measurement: 'PENDING', intervals: [], totals: [], origin: null });
  });
});

/**
 * The report of the time in each status of a product through the real app (ADR-0114): who reads it (the minimum role of the product's own setting, never an
 * organization admin without a role), the period, the cap of the read and what the response carries (ids and figures only).
 */
describe('the time in each status of a product through the app: GET /v1/products/:productId/time-in-status-metrics', () => {
  const w = ticketingWorld();
  const calendar = BusinessCalendar.defaultIn('America/Santiago').unwrap();
  const PERIOD = 'from=2026-01-01T00:00:00.000Z&to=2026-12-31T00:00:00.000Z';
  let pia: string; // a PRODUCT_ADMIN of product A

  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  /** Tokens are issued once at the start of a test and the figures here need hours to pass: each request carries a token issued at the clock's now. */
  const agent = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const report = async (who: Promise<Headers> | Headers, status: number, query = PERIOD, productId = w.productA) => w.as(w.http.get(`/v1/products/${productId}/time-in-status-metrics?${query}`), await who).expect(status);
  const setMinimum = async (minimumRole: string) => expectOk(await w.app.get(ConfigureTimeInStatusReport).execute({ actor: adminOf(w.productA), productId: w.productA, minimumRole }));

  beforeEach(async () => {
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Pia Productadmin' }));
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId, productId: w.productA, role: 'PRODUCT_ADMIN' }));
    pia = agentId;
    await w.dispatcher.drain();
  });

  it('is read by a PRODUCT_ADMIN of the product by default, and by no AGENT, SUPERVISOR or agent of another product', async () => {
    const ok = timeInStatusMetricsSchema.parse((await report(agent(pia), 200)).body);
    expect(ok.categories).toEqual([]);
    for (const who of [w.ada, w.grace]) expect(w.problem(await report(agent(who), 403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect(w.problem(await report(agent(w.sam), 403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect(w.problem(await report(agent(w.bob), 403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
  });

  it('follows the minimum role of its own setting, whichever the CSAT report one says', async () => {
    await setMinimum('SUPERVISOR');
    await report(agent(w.sam), 200);
    await report(agent(pia), 200);
    await report(agent(w.ada), 403);

    await setMinimum('AGENT');
    await report(agent(w.ada), 200);
    await report(agent(w.grace), 200);
    await report(agent(w.bob), 403); // a role in ANOTHER product is not a role in this one
  });

  it('refuses an organization admin without a role in the product, whatever the setting, and answers the outsider the same for a product that does not exist', async () => {
    expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true }));
    await setMinimum('AGENT');
    expect(w.problem(await report(agent(w.root), 403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect(w.problem(await report(agent(w.bob), 403, PERIOD, UNKNOWN)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
  });

  it('refuses a customer token and no credentials at the door', async () => {
    await report(w.customer(), 401);
    await w.http.get(`/v1/products/${w.productA}/time-in-status-metrics?${PERIOD}`).expect(401);
  });

  it('adds up the tickets of the product by category with the drill-down by status, in both units, ids only', async () => {
    const catalog = (await w.app.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY).findByProduct(w.productA)).unwrap().toSnapshot();
    const inProgress = catalog.statuses.find((s) => s.syncRole === 'REOPEN')?.id as string;
    const first = await openTicket();
    const second = await openTicket();
    w.clock.advance({ minutes: 60 });
    await w.as(w.http.post(`/v1/tickets/${first}/transitions`), await agent(w.ada)).send({ statusId: inProgress }).expect(200);
    w.clock.advance({ minutes: 120 });
    await w.dispatcher.drain();
    const now = w.clock.now();

    const body = timeInStatusMetricsSchema.parse((await report(agent(pia), 200, `from=${new Date(now.getTime() - 86_400_000).toISOString()}&to=${new Date(now.getTime() + 86_400_000).toISOString()}`)).body);

    const open = body.categories.find((c) => c.category === 'OPEN');
    const fresh = body.categories.find((c) => c.category === 'NEW');
    expect(open).toMatchObject({ ticketCount: 1, totalSeconds: 2 * HOUR, averageSeconds: 2 * HOUR });
    expect(open?.statuses).toEqual([{ statusId: inProgress, ticketCount: 1, totalSeconds: 2 * HOUR, averageSeconds: 2 * HOUR, totalBusinessSeconds: open?.totalBusinessSeconds, averageBusinessSeconds: open?.averageBusinessSeconds }]);
    expect(fresh).toMatchObject({ ticketCount: 2, totalSeconds: 3 * HOUR + HOUR });
    const startOfFirst = new Date(now.getTime() - 3 * 3_600_000);
    expect(fresh?.totalBusinessSeconds).toBe(
      Math.floor(Math.round(calendar.businessMinutesBetween(startOfFirst, new Date(startOfFirst.getTime() + 3_600_000)) * 60_000) / 1000) + Math.floor(Math.round(calendar.businessMinutesBetween(startOfFirst, now) * 60_000) / 1000),
    );
    // Ids and figures only (golden rule 7): no ticket, status name, subject or contact.
    const text = JSON.stringify(body);
    for (const secret of [first, second, 'Nuevo', 'En progreso', SECRET_BODY, SECRET_EMAIL, SECRET_NAME]) expect(text, secret).not.toContain(secret);
  });

  it('filters by the group and the alias the tickets entered through, ids only, and rejects a filter that is not an id (ADR-0116 §15)', async () => {
    const [group, alias, otherAlias] = [randomUUID(), randomUUID(), randomUUID()];
    const first = await openTicket();
    const second = await openTicket();
    await openTicket(); // entered through no group
    w.clock.advance({ minutes: 60 });
    await w.dispatcher.drain();
    const facts = w.app.get<Connection>(MONGO_CONNECTION).collection(TICKET_STATUS_FACTS_COLLECTION);
    await facts.updateOne({ _id: toBinary(first) }, { $set: { groupId: toBinary(group), aliasId: toBinary(alias) } });
    await facts.updateOne({ _id: toBinary(second) }, { $set: { groupId: toBinary(group), aliasId: toBinary(otherAlias) } });
    const now = w.clock.now();
    const period = `from=${new Date(now.getTime() - 86_400_000).toISOString()}&to=${new Date(now.getTime() + 86_400_000).toISOString()}`;
    const tickets = async (filter: string) => timeInStatusMetricsSchema.parse((await report(agent(pia), 200, `${period}${filter}`)).body).categories.find((c) => c.category === 'NEW')?.ticketCount ?? 0;

    expect(await tickets('')).toBe(3);
    expect(await tickets(`&groupId=${group}`)).toBe(2);
    expect(await tickets(`&aliasId=${alias}`)).toBe(1);
    expect(await tickets(`&groupId=${group}&aliasId=${otherAlias}`)).toBe(1);
    expect(await tickets(`&groupId=${alias}`)).toBe(0);
    for (const filter of ['&groupId=Mesa%20de%20Ayuda', '&aliasId=', `&aliasId=${alias}x`]) expect(w.problem(await report(agent(pia), 422, `${period}${filter}`)).code).toBe('VALIDATION_FAILED');
  });

  it('rejects an inverted period, a period over 366 days and a missing one as a validation error', async () => {
    for (const query of ['from=2026-12-31T00:00:00.000Z&to=2026-01-01T00:00:00.000Z', 'from=2024-01-01T00:00:00.000Z&to=2026-12-31T00:00:00.000Z', 'from=2026-01-01T00:00:00.000Z', '']) {
      expect(w.problem(await report(agent(pia), 422, query)).status).toBe(422);
    }
  });

  it('answers 422 TIME_IN_STATUS_PERIOD_TOO_LARGE on from when the period holds more tickets than the report reads, and 200 at the cap', async () => {
    const facts = w.app.get<Connection>(MONGO_CONNECTION).collection(TICKET_STATUS_FACTS_COLLECTION);
    const row = () => ({
      _id: toBinary(randomUUID()),
      tenantId: toBinary(TEST_TENANT_ID),
      productId: toBinary(w.productA),
      excluded: false,
      origin: null,
      marks: [{ version: 1, at: new Date('2026-03-01T10:00:00.000Z'), kind: 'STATUS', productId: toBinary(w.productA), statusId: toBinary(randomUUID()), statusCategory: 'OPEN', final: true }],
      measuredFrom: new Date('2026-03-01T10:00:00.000Z'),
      measuredUntil: null,
    });
    try {
      // The earlier tests of this file already left measured tickets of product A in the period: fill only up to the cap.
      const already = await facts.countDocuments({ productId: toBinary(w.productA), excluded: false, measuredFrom: { $lt: new Date('2026-04-01T00:00:00.000Z') } });
      await facts.insertMany(Array.from({ length: MAX_TIME_IN_STATUS_FACTS - already }, row) as never[]);
      const at = timeInStatusMetricsSchema.parse((await report(agent(pia), 200, 'from=2026-01-01T00:00:00.000Z&to=2026-04-01T00:00:00.000Z')).body);
      expect(at.categories.reduce((sum, c) => sum + c.ticketCount, 0)).toBe(MAX_TIME_IN_STATUS_FACTS);

      await facts.insertMany([row()] as never[]);
      const problem = w.problem(await report(agent(pia), 422, 'from=2026-01-01T00:00:00.000Z&to=2026-04-01T00:00:00.000Z'));
      expect(problem).toMatchObject({ code: 'TIME_IN_STATUS_PERIOD_TOO_LARGE', status: 422, field: 'from' });
      // A period that ends before they started answers (their intervals are open, so any later period still reaches them).
      await report(agent(pia), 200, 'from=2026-01-01T00:00:00.000Z&to=2026-03-01T00:00:00.000Z');
    } finally {
      await facts.deleteMany({ productId: toBinary(w.productA) });
    }
  }, 60_000);

  it('is documented in the OpenAPI as an additive route: 200 with the report and the 401, 403, 404, 422 and 500 problems', () => {
    const openapi = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8')) as {
      paths: Record<string, { get?: { responses: Record<string, { content?: Record<string, { schema?: { $ref?: string } }> }> } }>;
    };
    const route = openapi.paths['/v1/products/{productId}/time-in-status-metrics']?.get;
    expect(Object.keys(route?.responses ?? {}).sort()).toEqual(['200', '401', '403', '404', '422', '500']);
    expect(route?.responses['200']?.content?.['application/json']?.schema?.$ref).toBe('#/components/schemas/TimeInStatusMetrics');
    const parameters = (route as { parameters?: { name: string; in: string; required?: boolean }[] } | undefined)?.parameters ?? [];
    expect(parameters.filter((p) => p.in === 'query' && ['groupId', 'aliasId'].includes(p.name)).map((p) => [p.name, p.required ?? false])).toEqual([
      ['groupId', false],
      ['aliasId', false],
    ]);
  });
});
