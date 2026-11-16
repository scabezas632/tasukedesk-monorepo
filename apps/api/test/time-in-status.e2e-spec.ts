import { ticketTimeInStatusSchema } from '@tasuke/contracts';
import type { TicketTimeInStatus } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import { STATUS_CATALOG_REPOSITORY } from '../src/products/products.tokens.js';
import { BusinessCalendar } from '../src/shared/kernel/business-calendar.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, SECRET_NOTE, ticketingWorld, UNKNOWN } from './support/ticketing-world.js';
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
