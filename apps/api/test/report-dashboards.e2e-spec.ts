import { reportCardResultSchema, reportCardTicketsSchema, reportDashboardListSchema, reportDashboardSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';

const DAY_MS = 86_400_000;
const byTopic = { title: 'Created by topic', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'TOPIC' }], filters: [], shape: 'TABLE', place: { x: 0, y: 0, w: 24, h: 8 } };

/**
 * The report dashboards through the real app and a real MongoDB (ADR-0192): what the controller spec cannot see, which is the first dashboard of a new product, the
 * figures over tickets really opened, and the rows of the list behind them.
 */
describe('the report dashboards of a product through the app', () => {
  const w = ticketingWorld();
  const route = (path = '') => `/v1/products/${w.productA}/report-dashboards${path}`;
  const as = (agentId: string) => w.agent(agentId);
  const period = (): string => {
    const day = (from: number): string => new Date(w.clock.now().getTime() + from * DAY_MS).toISOString().slice(0, 10);
    return `from=${day(-7)}&to=${day(1)}`;
  };

  beforeEach(async () => {
    for (const name of ['report_dashboards', 'report_dashboard_seeds']) await w.connection.collection(name).deleteMany({});
    await w.dispatcher.drain();
  });

  it('gives a new product «General», for its supervisors, and every one of its cards has a result', async () => {
    const { items } = reportDashboardListSchema.parse((await w.as(w.http.get(route()), as(w.sam)).expect(200)).body);
    expect(items).toMatchObject([{ name: 'General', minimumRole: 'SUPERVISOR', cardCount: 9 }]);
    expect((await w.as(w.http.get(route()), as(w.ada)).expect(200)).body).toEqual({ items: [] });

    const id = items[0]?.id ?? '';
    const { cards } = reportDashboardSchema.parse((await w.as(w.http.get(route(`/${id}`)), as(w.sam)).expect(200)).body);
    for (const card of cards) {
      const result = reportCardResultSchema.parse((await w.as(w.http.get(route(`/${id}/cards/${card.id}/result?${period()}`)), as(w.sam)).expect(200)).body);
      expect(result, card.title).toMatchObject({ measure: card.measure, missing: [], timeZone: 'America/Santiago' });
      expect(result.figures?.total.count, card.title).toBe(0);
    }
  });

  it('counts the tickets that were opened, and opens the ones behind the figure as the list shows them', async () => {
    const opened: string[] = [];
    for (let n = 0; n < 3; n += 1) opened.push(((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id);
    await w.dispatcher.drain();
    w.clock.advance({ seconds: 1 }); // a period ends before the instant it is read at, and this clock stands still

    const body = { name: 'Support', periodDays: 7, minimumRole: 'AGENT', cards: [byTopic] };
    const { id } = (await w.as(w.http.post(route()), as(w.sam)).send(body).expect(201)).body as { id: string };
    const card = reportDashboardSchema.parse((await w.as(w.http.get(route(`/${id}`)), as(w.ada)).expect(200)).body).cards[0]?.id ?? '';
    const result = (await w.as(w.http.get(route(`/${id}/cards/${card}/result?${period()}`)), as(w.ada)).expect(200)).body as unknown;
    const { figures } = reportCardResultSchema.parse(result);
    expect(figures).toMatchObject({ total: { count: 3 }, groups: [{ keys: [{ kind: 'NONE', value: null }], figures: { count: 3 } }] });
    expect(JSON.stringify(result)).not.toContain(SECRET_BODY);

    const tickets = route(`/${id}/cards/${card}/tickets?${period()}&limit=2&group=${encodeURIComponent(figures?.groups[0]?.id ?? '')}`);
    const first = reportCardTicketsSchema.parse((await w.as(w.http.get(tickets), as(w.ada)).expect(200)).body);
    const second = reportCardTicketsSchema.parse((await w.as(w.http.get(`${tickets}&cursor=${encodeURIComponent(first.nextCursor ?? '')}`), as(w.ada)).expect(200)).body);
    expect([first.total, second.total, second.nextCursor]).toEqual([3, 3, null]);
    expect([...first.items, ...second.items].map((item) => item.id).sort()).toEqual([...opened].sort());
  });

  it('keeps a dashboard that was deleted from coming back', async () => {
    const { items } = (await w.as(w.http.get(route()), as(w.sam)).expect(200)).body as { items: { id: string }[] };
    await w.as(w.http.delete(route(`/${items[0]?.id ?? ''}`)), as(w.sam)).expect(204);
    await w.dispatcher.drain();
    expect((await w.as(w.http.get(route()), as(w.sam)).expect(200)).body).toEqual({ items: [] });
    expect(await w.connection.collection('report_dashboard_seeds').countDocuments({})).toBe(3); // the mark of each product of the world stays
  });
});
