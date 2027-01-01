import { organizationReportDashboardListSchema, organizationReportDashboardSchema, reportCardResultSchema, reportCardTicketsSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { expectOk } from './support/result.js';
import { SECRET_BODY, admin, ticketingWorld } from './support/ticketing-world.js';

const DAY_MS = 86_400_000;
const byProduct = { title: 'Created by product', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'OWN_PRODUCT' }], filters: [], shape: 'TABLE', place: { x: 0, y: 0, w: 24, h: 8 } };
const content = { name: 'Everything', periodDays: 7, minimumRole: 'AGENT', cards: [byProduct] };

/** The report dashboards of several products through the real app and a real MongoDB (ADR-0192 §8): who reaches one, its figures over tickets really opened, and what a deleted product leaves. */
describe('the report dashboards of the organization through the app', () => {
  const w = ticketingWorld();
  const route = (path = '') => `/v1/report-dashboards${path}`;
  const as = (agentId: string) => w.agent(agentId);
  const grant = async (agentId: string, productId: string, role: 'AGENT' | 'SUPERVISOR') => {
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId, productId, role }));
  };
  const create = async (productIds: string[]): Promise<string> =>
    ((await w.as(w.http.post(route()), as(w.sam)).send({ ...content, productIds }).expect(201)).body as { id: string }).id;
  const read = async (id: string) => organizationReportDashboardSchema.parse((await w.as(w.http.get(route(`/${id}`)), as(w.sam)).expect(200)).body);

  beforeEach(async () => {
    await w.connection.collection('organization_report_dashboards').deleteMany({});
    await grant(w.sam, w.productB, 'SUPERVISOR');
  });

  it('counts the tickets of every product as one, and opens the ones of each', async () => {
    for (const key of [w.serviceKeyA, w.serviceKeyA, w.serviceKeyB]) {
      await w.as(w.http.post('/v1/tickets'), w.service(key)).send({ body: SECRET_BODY, requester: { email: 'jane@acme.example.com', displayName: 'Jane' } }).expect(201);
    }
    await w.dispatcher.drain();
    w.clock.advance({ seconds: 1 }); // a period ends before the instant it is read at, and this clock stands still

    const id = await create([w.productA, w.productB]);
    const card = (await read(id)).cards[0]?.id ?? '';
    const day = (from: number): string => new Date(w.clock.now().getTime() + from * DAY_MS).toISOString().slice(0, 10);
    const period = `from=${day(-7)}&to=${day(1)}`;
    const result = (await w.as(w.http.get(route(`/${id}/cards/${card}/result?${period}`)), as(w.sam)).expect(200)).body as unknown;
    const { figures } = reportCardResultSchema.parse(result);
    expect(figures?.total).toEqual({ count: 3 });
    expect(figures?.groups.map(({ keys, figures: of }) => [keys[0]?.value, keys[0]?.name, of.count])).toEqual([[w.productA, 'Product AAA', 2], [w.productB, 'Product BBB', 1]]);
    expect(JSON.stringify(result)).not.toContain(SECRET_BODY);

    const tickets = route(`/${id}/cards/${card}/tickets?${period}&group=${encodeURIComponent(figures?.groups[1]?.id ?? '')}`);
    expect(reportCardTicketsSchema.parse((await w.as(w.http.get(tickets), as(w.sam)).expect(200)).body)).toMatchObject({ items: [{ productId: w.productB }], total: 1, nextCursor: null });
  });

  it('shows it only to who has its least role in every one of its products', async () => {
    const id = await create([w.productA, w.productB]);
    expect((await w.as(w.http.get(route()), as(w.ada)).expect(200)).body).toEqual({ items: [] });
    await w.as(w.http.get(route(`/${id}`)), as(w.ada)).expect(404);
    expect(w.problem(await w.as(w.http.post(route()), as(w.ada)).send({ ...content, productIds: [w.productA, w.productB] }).expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });

    await grant(w.ada, w.productB, 'AGENT');
    expect(organizationReportDashboardListSchema.parse((await w.as(w.http.get(route()), as(w.ada)).expect(200)).body).items).toMatchObject([{ id, cardCount: 1 }]);
    expect(w.problem(await w.as(w.http.delete(route(`/${id}`)), as(w.ada)).expect(403))).toMatchObject({ code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
  });

  it('takes a product that is deleted out of the list, and the dashboard stays', async () => {
    await grant(w.sam, w.productEmpty, 'SUPERVISOR');
    const id = await create([w.productEmpty, w.productA]);
    expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true })); // who may delete a product (ADR-0115)
    await w.as(w.http.post(`/v1/products/${w.productEmpty}/deactivate`), as(w.root)).expect(204);
    await w.as(w.http.delete(`/v1/products/${w.productEmpty}`), as(w.root)).expect(204);
    expect(await read(id)).toMatchObject({ productIds: [w.productA], version: 2, cards: [{ title: 'Created by product' }] });
  });
});
