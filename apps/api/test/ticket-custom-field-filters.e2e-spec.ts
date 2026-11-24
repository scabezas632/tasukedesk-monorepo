import { customFieldCreatedSchema, searchTicketsRequestSchema, ticketListSchema, ticketSearchPageSchema, ticketStatusCountsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { configurationWorld } from './support/configuration-world.js';
import { expectOk } from './support/result.js';
import { admin, SECRET_BODY } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * The inbox filter and columns by custom field value through the real app (ADR-0118 §10, §14, Q9): `GET /v1/tickets?productId=…&customField=<fieldId>:<op>:<value>`,
 * checked against the product's catalog (the operator against the field's type), the same clauses on the counts of the board and the search, and the values of the
 * columns asked for (`customFieldColumn`) on each row.
 */
describe('custom field filters and columns of the ticket list: GET /v1/tickets, GET /v1/tickets/status-counts and POST /v1/tickets/search', () => {
  const world = configurationWorld();
  const { w } = world;

  const addField = async (admin: Headers, body: object): Promise<string> =>
    customFieldCreatedSchema.parse((await w.as(w.http.post(`/v1/products/${w.productA}/custom-fields`), admin).send(body).expect(201)).body).id;
  const open = async (customFields: object): Promise<string> => (await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY, customFields }).expect(201)).body.id as string;
  const list = (query: string) => w.as(w.http.get(`/v1/tickets?${query}`), w.agent(w.ada));

  const seed = async () => {
    const admin = await world.productAdminOf(w.productA);
    const platform = await addField(admin, { key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] });
    const urgent = await addField(admin, { key: 'urgent', label: 'Urgente', type: 'CHECKBOX' });
    const seats = await addField(admin, { key: 'seats', label: 'Puestos', type: 'NUMBER' });
    const notes = await addField(admin, { key: 'notes', label: 'Notas', type: 'TEXT' });
    const web = await open({ platform: 'web', urgent: true, seats: 12 });
    const app = await open({ platform: 'app', urgent: false, seats: 40 });
    const none = await open({});
    return { platform, urgent, seats, notes, web, app, none };
  };

  it('lists the tickets of the product whose values match every clause, and carries the values of the columns asked for', async () => {
    const { platform, urgent, seats, web, app } = await seed();
    const ids = async (query: string) => ticketListSchema.parse((await list(`productId=${w.productA}&${query}`).expect(200)).body).items.map((item) => item.id);

    expect(await ids(`customField=${platform}:is:web`)).toEqual([web]);
    expect(await ids(`customField=${urgent}:is:false`)).toEqual([app]);
    expect(new Set(await ids(`customField=${seats}:gte:10`))).toEqual(new Set([web, app]));
    expect(await ids(`customField=${seats}:gte:10&customField=${seats}:lte:20`)).toEqual([web]);
    expect(await ids(`customField=${platform}:is:app&customField=${seats}:lte:20`)).toEqual([]);

    const page = ticketListSchema.parse((await list(`productId=${w.productA}&customField=${platform}:is:web&customFieldColumn=${platform}&customFieldColumn=${seats}`).expect(200)).body);
    expect(page.items[0]?.customFields).toEqual([
      { fieldId: platform, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'web', label: 'Web' },
      { fieldId: seats, key: 'seats', type: 'NUMBER', fill: 'MANUAL', value: 12 },
    ]);
    expect(ticketListSchema.parse((await list(`productId=${w.productA}`).expect(200)).body).items.every((item) => item.customFields === undefined)).toBe(true);
  });

  it('lists the tickets whose MULTI_SELECT includes any of the options asked, each once, and carries its list in a column (Q8, Q9)', async () => {
    const admin = await world.productAdminOf(w.productA);
    const modules = await addField(admin, { key: 'modules', label: 'Módulos', type: 'MULTI_SELECT', options: [{ value: 'planos', label: 'Planos' }, { value: 'costos', label: 'Costos' }, { value: 'ventas', label: 'Ventas' }] });
    const both = await open({ modules: ['planos', 'costos'] });
    const sales = await open({ modules: ['ventas'] });
    await open({});
    const ids = async (query: string) => ticketListSchema.parse((await list(`productId=${w.productA}&${query}`).expect(200)).body).items.map((item) => item.id);

    expect(await ids(`customField=${modules}:includes:costos`)).toEqual([both]);
    expect(new Set(await ids(`customField=${modules}:includes:planos&customField=${modules}:includes:ventas`))).toEqual(new Set([both, sales]));
    expect(await ids(`customField=${modules}:includes:planos&customField=${modules}:includes:costos`)).toEqual([both]); // matched by both options, listed once
    const page = ticketListSchema.parse((await list(`productId=${w.productA}&customField=${modules}:includes:costos&customFieldColumn=${modules}`).expect(200)).body);
    expect(page.items[0]?.customFields).toEqual([{ fieldId: modules, key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['planos', 'costos'], label: ['Planos', 'Costos'] }]);
  });

  it('applies the same clauses to the counts of the board and to a search', async () => {
    const { seats, web } = await seed();
    const statusId = ticketListSchema.parse((await list(`productId=${w.productA}`).expect(200)).body).items[0]?.statusId;
    const counts = ticketStatusCountsSchema.parse((await w.as(w.http.get(`/v1/tickets/status-counts?productId=${w.productA}&statusIds=${statusId}&customField=${seats}:lte:20`), w.agent(w.ada)).expect(200)).body);
    expect(counts.counts).toEqual([{ statusId, count: 1, capped: false }]);

    const body = searchTicketsRequestSchema.parse({ q: SECRET_BODY.split(' ').slice(0, 2).join(' '), productId: w.productA, customField: [`${seats}:lte:20`], customFieldColumn: [seats] });
    const found = ticketSearchPageSchema.parse((await w.as(w.http.post('/v1/tickets/search'), w.agent(w.ada)).send(body).expect(200)).body);
    expect(found.items.map((item) => [item.id, item.customFields?.map((v) => v.value)])).toEqual([[web, [12]]]);
  });

  // ADR-0120 §8: an organization field has the same id in every product that adopted it, so its filter and column need no product, within what the agent sees.
  it('filters and shows a column by an organization field adopted in two products without a product, over the tickets the agent sees only', async () => {
    const plan = customFieldCreatedSchema.parse((await w.as(w.http.post('/v1/organization/custom-fields'), world.owner).send({ key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'gold', label: 'Oro' }, { value: 'free', label: 'Gratis' }] }).expect(201)).body).id;
    for (const productId of [w.productA, w.productB]) await w.as(w.http.post(`/v1/products/${productId}/custom-fields/${plan}/adopt`), await world.productAdminOf(productId)).send({}).expect(204);
    const goldA = await open({ plan: 'gold' });
    await open({ plan: 'free' });
    const goldB = (await w.as(w.http.post('/v1/tickets'), await w.customer({}, w.productB, 'B')).send({ body: SECRET_BODY, customFields: { plan: 'gold' } }).expect(201)).body.id as string;
    const both = await world.agentWith(w.productA, 'SUPERVISOR', 'Supervisor of A and B');
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: both.id, productId: w.productB, role: 'SUPERVISOR' }));
    const ids = async (who: Headers, query: string) => ticketListSchema.parse((await w.as(w.http.get(`/v1/tickets?${query}`), who).expect(200)).body).items.map((item) => item.id);

    expect(new Set(await ids(both.headers, `customField=${plan}:is:gold`))).toEqual(new Set([goldA, goldB]));
    expect(await ids(w.agent(w.ada), `customField=${plan}:is:gold`)).toEqual([goldA]); // ada has no role in B: B's ticket stays out
    expect(await ids(w.agent(w.bob), `customField=${plan}:is:gold`)).toEqual([goldB]);

    const page = ticketListSchema.parse((await w.as(w.http.get(`/v1/tickets?customField=${plan}:is:gold&customFieldColumn=${plan}`), both.headers).expect(200)).body);
    expect(page.items.map((item) => item.customFields)).toEqual([0, 1].map(() => [{ fieldId: plan, key: 'plan', type: 'SELECT', fill: 'MANUAL', value: 'gold', label: 'Oro' }]));
    const body = searchTicketsRequestSchema.parse({ q: SECRET_BODY.split(' ').slice(0, 2).join(' '), customField: [`${plan}:is:gold`] });
    const found = ticketSearchPageSchema.parse((await w.as(w.http.post('/v1/tickets/search'), both.headers).send(body).expect(200)).body);
    expect(new Set(found.items.map((item) => item.id))).toEqual(new Set([goldA, goldB]));

    // a product's own field still needs the product, also beside an organization field
    const platform = await addField(await world.productAdminOf(w.productA), { key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }] });
    expect(w.problem(await w.as(w.http.get(`/v1/tickets?customField=${plan}:is:gold&customField=${platform}:is:web`), both.headers).expect(422))).toMatchObject({ code: 'CUSTOM_FIELD_FILTER_NEEDS_PRODUCT' });
  });

  it('refuses a filter without a product, on a TEXT field, with an operator the type does not take, or of a field of another product', async () => {
    const { platform, notes, seats } = await seed();
    expect(w.problem(await list(`customField=${platform}:is:web`).expect(422))).toMatchObject({ code: 'CUSTOM_FIELD_FILTER_NEEDS_PRODUCT' });
    for (const clause of [`${notes}:is:x`, `${seats}:is:12`, `${platform}:gte:a`, `${platform}:is:web`]) {
      const product = clause.startsWith(platform) && clause.endsWith(':is:web') ? w.productB : w.productA; // the last: a field of product A asked in product B
      expect(w.problem(await w.as(w.http.get(`/v1/tickets?productId=${product}&customField=${clause}`), w.agent(w.ada)).expect(422))).toMatchObject({ code: 'INVALID_TICKET_QUERY' });
    }
    expect(w.problem(await list(`productId=${w.productA}&customField=${platform}:contains:web`).expect(422))).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
