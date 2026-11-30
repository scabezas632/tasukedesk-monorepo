import { companyListSchema, productAgentListSchema, productSchema, statusCatalogSchema, teamListSchema, teamSchema, topicListSchema, workflowVersionListSchema, workflowVersionSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import { UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * Reading the configuration of a product through the real app (ADR-0038, extending ADR-0017): everybody who holds a role in the product reads it (an AGENT needs the names
 * behind the ids of its tickets), and only that: a role in another product, the platform mark alone and a customer read nothing, and writing stays the PRODUCT_ADMIN's.
 */
describe('reading the configuration of a product as a member: /v1/products/:productId/...', () => {
  const world = configurationWorld();
  const { w } = world;

  const get = (who: Headers, path: string) => w.as(w.http.get(path), who);
  /** The members under test, each as the headers of a real agent of product A (built when the test runs, once the world exists). */
  const members: ReadonlyArray<readonly [string, () => Headers]> = [
    ['an AGENT', () => w.agent(w.ada)],
    ['a SUPERVISOR', () => w.agent(w.sam)],
  ];

  describe.each(members)('as %s of the product', (_, who) => {
    it('reads the product, without how it verifies its customers', async () => {
      const res = await get(who(), `/v1/products/${w.productA}`).expect(200);
      expect(productSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toMatchObject({ id: w.productA, prefix: 'AAA', customerIdentity: null });
    });

    it('reads the status catalog, archived statuses marked', async () => {
      const admin = await world.productAdminOf(w.productA);
      const added = await w.as(w.http.post(`/v1/products/${w.productA}/statuses`), admin).send({ name: 'Obsoleto', category: 'ON_HOLD' }).expect(201);
      await w.as(w.http.post(`/v1/products/${w.productA}/statuses/${(added.body as { id: string }).id}/archive`), admin).expect(204);
      const res = await get(who(), `/v1/products/${w.productA}/statuses`).expect(200);
      expect(statusCatalogSchema.parse(res.body)).toEqual(res.body);
      const statuses = (res.body as { statuses: Array<{ name: string; archived: boolean }> }).statuses;
      expect(statuses).toHaveLength(9); // the eight seeded (ADR-0020, ADR-0125 §4) and the archived one
      expect(statuses.find((s) => s.name === 'Obsoleto')?.archived).toBe(true);
    });

    it('reads the topics, archived ones too', async () => {
      const admin = await world.productAdminOf(w.productA);
      const topic = ((await w.as(w.http.post(`/v1/products/${w.productA}/topics`), admin).send({ name: 'Acceso' }).expect(201)).body as { id: string }).id;
      await w.as(w.http.post(`/v1/topics/${topic}/archive`), admin).expect(204);
      const res = await get(who(), `/v1/products/${w.productA}/topics`).expect(200);
      expect(topicListSchema.parse(res.body)).toEqual(res.body);
      expect((res.body as { items: Array<{ name: string; archived: boolean }> }).items).toMatchObject([{ name: 'Acceso', archived: true }]);
    });

    it('reads the teams, in a list and by id, with their members by id', async () => {
      const list = await get(who(), `/v1/products/${w.productA}/teams`).expect(200);
      expect(teamListSchema.parse(list.body)).toEqual(list.body);
      expect((list.body as { items: Array<{ id: string }> }).items.map((t) => t.id)).toContain(w.helpDeskA);
      const one = await get(who(), `/v1/teams/${w.helpDeskA}`).expect(200);
      expect(teamSchema.parse(one.body)).toEqual(one.body);
      expect(one.body).toMatchObject({ id: w.helpDeskA, productId: w.productA, level: 1, helpDesk: true });
    });

    it('reads every version of the workflow, in a list and by number', async () => {
      const list = await get(who(), `/v1/products/${w.productA}/workflow-versions`).expect(200);
      expect(workflowVersionListSchema.parse(list.body)).toEqual(list.body);
      expect((list.body as { items: Array<{ number: number }> }).items.length).toBeGreaterThan(0);
      const one = await get(who(), `/v1/products/${w.productA}/workflow-versions/1`).expect(200);
      expect(workflowVersionSchema.parse(one.body)).toEqual(one.body);
      expect(one.body).toMatchObject({ number: 1 });
    });

    it('reads the agents of the product by id and display name only: no e-mail, roles, platform mark or providers', async () => {
      const res = await get(who(), `/v1/products/${w.productA}/agents`).expect(200);
      expect(productAgentListSchema.parse(res.body)).toEqual(res.body);
      const items = (res.body as { items: Array<Record<string, unknown>> }).items;
      expect(items.map((a) => a['id'])).toEqual(expect.arrayContaining([w.ada, w.sam]));
      expect(items.map((a) => a['id'])).not.toContain(w.bob); // an agent of another product only
      for (const item of items) expect(Object.keys(item).sort()).toEqual(['active', 'assignable', 'avatar', 'displayName', 'id']);
      expect(items.find((a) => a['id'] === w.ada)).toEqual({ id: w.ada, displayName: 'Ada Lovelace', active: true, avatar: null, assignable: true });
      expect(JSON.stringify(res.body)).not.toMatch(/@|role|platformAdmin|identities|google/i);
    });

    it('reads the registry of companies', async () => {
      const res = await get(who(), '/v1/companies').expect(200);
      expect(companyListSchema.parse(res.body)).toEqual(res.body);
    });

    it('still cannot change the configuration (403)', async () => {
      const as = (request: ReturnType<typeof w.http.post>) => w.as(request, who());
      const refused = [
        await as(w.http.post(`/v1/products/${w.productA}/statuses`)).send({ name: 'Nuevo estado', category: 'OPEN' }),
        await as(w.http.post(`/v1/products/${w.productA}/topics`)).send({ name: 'Tema' }),
        await as(w.http.post(`/v1/products/${w.productA}/teams`)).send({ name: 'Equipo', level: 2 }),
        await w.as(w.http.put(`/v1/teams/${w.helpDeskA}/level`), who()).send({ level: 2 }),
        await w.as(w.http.put(`/v1/products/${w.productA}/customer-identity`), who()).send({ issuer: 'https://login.acme.example.com', jwksUri: 'https://keys.acme.example.com/jwks.json' }),
        await w.as(w.http.post('/v1/companies'), who()).send({ name: 'Acme' }),
      ];
      for (const res of refused) expect(res.status).toBe(403);
    });
  });

  it('pages the agents of a product without repeating or losing one, ends with a null cursor, and refuses a query nobody declared (422)', async () => {
    const who = w.agent(w.ada);
    const all = ((await get(who, `/v1/products/${w.productA}/agents`).expect(200)).body as { items: Array<{ id: string }> }).items.map((item) => item.id);
    expect(all.length).toBeGreaterThan(1); // the paging below is only worth something with more than a page
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < all.length + 1; page += 1) {
      const url = `/v1/products/${w.productA}/agents?limit=1${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`;
      const body = (await get(who, url).expect(200)).body as { items: Array<{ id: string }>; nextCursor: string | null };
      expect(body.items).toHaveLength(1);
      seen.push(...body.items.map((item) => item.id));
      cursor = body.nextCursor;
      if (cursor === null) break;
    }
    expect(cursor).toBeNull(); // the last page says so
    expect(new Set(seen).size).toBe(seen.length); // no page repeats an agent
    expect(seen).toEqual(all); // and none is lost, in the same order
    expect(w.problem(await get(who, `/v1/products/${w.productA}/agents?productId=${w.productB}`).expect(422)).code).toBe('VALIDATION_FAILED');
    expect(w.problem(await get(who, `/v1/products/${w.productA}/agents?cursor=not-a-cursor`).expect(422)).code).toBe('INVALID_LIST_QUERY');
  });

  it('refuses an agent of another product on every read of this one (403), whether or not the ids exist', async () => {
    const outsiders = [w.agent(w.bob), (await world.agentWith(w.productB, 'SUPERVISOR')).headers];
    for (const who of outsiders) {
      for (const path of [
        `/v1/products/${w.productA}`,
        `/v1/products/${w.productA}/statuses`,
        `/v1/products/${w.productA}/topics`,
        `/v1/products/${w.productA}/teams`,
        `/v1/teams/${w.helpDeskA}`,
        `/v1/products/${w.productA}/workflow-versions`,
        `/v1/products/${w.productA}/workflow-versions/1`,
        `/v1/products/${UNKNOWN}/statuses`,
      ]) {
        expect(w.problem(await get(who, path).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      }
      expect(w.problem(await get(who, `/v1/products/${w.productA}/agents`).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await get(who, `/v1/products/${UNKNOWN}/agents`).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    }
  });

  it('refuses a non-member of the product with ONE code on every read, the agents directory included', async () => {
    const outsider = w.agent(w.bob);
    const codes = new Set<string>();
    for (const path of [`/v1/products/${w.productA}/statuses`, `/v1/products/${w.productA}/agents`]) codes.add(w.problem(await get(outsider, path).expect(403)).code as string);
    expect([...codes]).toEqual(['PRODUCT_ADMINISTRATION_NOT_ALLOWED']);
  });

  it('refuses the platform mark without a role (403): it gives no access to the configuration of a product (ADR-0017)', async () => {
    for (const path of [`/v1/products/${w.productA}/statuses`, `/v1/products/${w.productA}/topics`, `/v1/products/${w.productA}/teams`, `/v1/products/${w.productA}/workflow-versions`]) {
      expect(w.problem(await get(world.owner, path).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    }
    expect(w.problem(await get(world.owner, `/v1/products/${w.productA}/agents`).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
  });

  it('refuses a customer token (401): it is not an agent', async () => {
    const customer = await w.customer();
    for (const path of [`/v1/products/${w.productA}`, `/v1/products/${w.productA}/statuses`, `/v1/products/${w.productA}/teams`, `/v1/products/${w.productA}/workflow-versions`, `/v1/products/${w.productA}/agents`, '/v1/companies']) {
      await get(customer, path).expect(401);
    }
  });
});
