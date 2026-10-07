import { teamCreatedSchema, teamListSchema, teamSchema } from '@tasuke/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { LETTERED_PRODUCT, LETTERED_TEAM, storeProduct, storeTeam } from './support/lettered-ids.js';
import { captureLogs } from './support/log-capture.js';
import { UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const SECRET_TEAM_NAME = 'Secret team name';

/**
 * The teams through the real app (ADR-0017, ADR-0019, ADR-0025): who creates and reads them. The guard only authenticates; the use case authorizes (golden rule 9): the
 * PRODUCT_ADMIN of the product, and nobody else, the platform admin without a membership included (the mark does not run a product). A team is told with its members by
 * agent id, never by name.
 */
describe('teams through the app: /v1/products/:productId/teams and /v1/teams/:teamId', () => {
  const world = configurationWorld();
  const { w } = world;
  const logs = captureLogs();

  beforeEach(() => {
    logs.start();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const create = (who: Headers, productId: string, body: unknown) => w.as(w.http.post(`/v1/products/${productId}/teams`), who).send(body as object);
  const list = (who: Headers, productId: string, query = '') => w.as(w.http.get(`/v1/products/${productId}/teams${query}`), who);
  const read = (who: Headers, teamId: string) => w.as(w.http.get(`/v1/teams/${teamId}`), who);
  const body = (overrides: Record<string, unknown> = {}) => ({ name: 'Facturación 2', level: 2, ...overrides });
  const storedTeam = (id: string) => w.connection.collection('teams').findOne({ _id: toBinary(id) });
  type Page = { items: Array<{ id: string; name: string; level: number; helpDesk: boolean; memberIds: string[] }>; nextCursor: string | null };

  describe('creating a team (PRODUCT_ADMIN of the product)', () => {
    it('creates a specialist team: 201 with its id, in its product and with no member', async () => {
      const admin = await world.productAdminOf(w.productA);
      const res = await create(admin, w.productA, body()).expect(201);
      expect(teamCreatedSchema.parse(res.body)).toEqual(res.body);
      const { id } = res.body as { id: string };
      expect(await storedTeam(id)).toMatchObject({ productId: toBinary(w.productA), name: 'Facturación 2', level: 2, members: [] });
      expect(((await read(admin, id).expect(200)).body as { memberIds: string[] }).memberIds).toEqual([]);
    });

    it('creates the help desk of a product that has none, which is what lets the product take tickets (ADR-0020)', async () => {
      const { id } = (await create(await world.productAdminOf(w.productEmpty), w.productEmpty, body({ name: 'Mesa de ayuda', level: 1 })).expect(201)).body as { id: string };
      expect(await storedTeam(id)).toMatchObject({ level: 1 });
    });

    it('trims the name as the domain keeps it, and audits the creation with the ids and the level, never the name', async () => {
      const admin = await world.agentWith(w.productA, 'PRODUCT_ADMIN');
      const { id } = (await create(admin.headers, w.productA, body({ name: `  ${SECRET_TEAM_NAME}  ` })).expect(201)).body as { id: string };
      expect(await storedTeam(id)).toMatchObject({ name: SECRET_TEAM_NAME });
      await w.dispatcher.drain();
      const entries = await w.audit.listByAggregate('Team', id);
      expect(entries.map((e) => [e.eventType, e.facts, e.actor])).toEqual([['products.team-created', { teamId: id, productId: w.productA, level: 2 }, { type: 'AGENT', id: admin.id }]]);
      logs.expectLive();
      expect(JSON.stringify([entries, logs.lines, await w.connection.collection('outbox').find().toArray()])).not.toContain(SECRET_TEAM_NAME);
    });

    it('finds the product by any spelling of its id', async () => {
      await storeProduct(w.app, LETTERED_PRODUCT, 'LTR'); // an id with letters: its upper case is another text for the same id
      const admin = await world.productAdminOf(LETTERED_PRODUCT);
      const { id } = (await create(admin, LETTERED_PRODUCT.toUpperCase(), body()).expect(201)).body as { id: string };
      expect(await storedTeam(id)).toMatchObject({ productId: toBinary(LETTERED_PRODUCT) });
    });

    it('answers 409 HELP_DESK_ALREADY_EXISTS for a second level-1 team, writing nothing (ADR-0025)', async () => {
      const teams = await w.count('teams');
      expect(w.problem(await create(await world.productAdminOf(w.productA), w.productA, body({ level: 1 })).expect(409))).toMatchObject({ code: 'HELP_DESK_ALREADY_EXISTS', status: 409 });
      expect(await w.count('teams')).toBe(teams);
    });

    it.each([
      ['no name', { name: undefined }],
      ['a blank name', { name: '   ' }],
      ['a level of zero', { level: 0 }],
      ['a level that is text', { level: '2' }],
      ['members in the body', { members: [UNKNOWN] }],
      ['a product in the body', { productId: UNKNOWN }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), writing nothing', async (_, overrides) => {
      const teams = await w.count('teams');
      expect(w.problem(await create(await world.productAdminOf(w.productA), w.productA, body(overrides)).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(await w.count('teams')).toBe(teams);
    });

    it('refuses everybody who is not a PRODUCT_ADMIN of the product (403), the platform admin without a membership included, before it is known whether the product exists', async () => {
      const teams = await w.count('teams');
      for (const who of await world.notAdminsOfA()) {
        expect(w.problem(await create(who, w.productA, body()).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect((await create(who, UNKNOWN, body()).expect(403)).status).toBe(403);
      }
      expect(await w.count('teams')).toBe(teams);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await create(await w.customer(), w.productA, body()).expect(401);
      await create(w.service(w.serviceKeyA), w.productA, body()).expect(401);
      await w.http.post(`/v1/products/${w.productA}/teams`).send(body()).expect(401);
    });
  });

  describe('listing and reading the teams of a product (PRODUCT_ADMIN of the product)', () => {
    it('lists the teams of the product newest first as the schema says, with their members by agent id and never by name', async () => {
      const admin = await world.productAdminOf(w.productA);
      const res = await list(admin, w.productA).expect(200);
      expect(teamListSchema.parse(res.body)).toEqual(res.body);
      const page = res.body as Page;
      expect(page.items.map((t) => [t.name, t.level, t.helpDesk, t.memberIds])).toEqual([
        ['Facturación', 2, false, [w.grace]],
        ['Mesa de ayuda', 1, true, [w.ada]],
      ]);
      expect(page.nextCursor).toBeNull();
      expect(JSON.stringify(res.body)).not.toMatch(/Ada Lovelace|Grace Hopper/);
    });

    it('lists only the teams of that product, and an empty page for a product that has none', async () => {
      expect(((await list(await world.productAdminOf(w.productB), w.productB).expect(200)).body as Page).items.map((t) => t.name)).toEqual(['Mesa de ayuda']);
      expect(((await list(await world.productAdminOf(w.productEmpty), w.productEmpty).expect(200)).body as Page).items).toEqual([]);
    });

    it('pages by cursor: each team once, in order, and no cursor after the last page', async () => {
      const admin = await world.productAdminOf(w.productA);
      const first = (await list(admin, w.productA, '?limit=1').expect(200)).body as Page;
      expect(first.items.map((t) => t.name)).toEqual(['Facturación']);
      const second = (await list(admin, w.productA, `?limit=1&cursor=${encodeURIComponent(first.nextCursor as string)}`).expect(200)).body as Page;
      expect(second.items.map((t) => t.name)).toEqual(['Mesa de ayuda']);
      expect(second.nextCursor).toBeNull();
    });

    it.each([
      ['a limit of zero', '?limit=0'],
      ['a limit over 100', '?limit=101'],
      ['a parameter nobody declared', '?productId=x'],
    ])('refuses %s with a 422 VALIDATION_FAILED', async (_, query) => {
      expect(w.problem(await list(await world.productAdminOf(w.productA), w.productA, query).expect(422))).toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    });

    it('refuses a cursor the API did not make with a 422 INVALID_LIST_QUERY, without repeating it', async () => {
      const res = await list(await world.productAdminOf(w.productA), w.productA, '?cursor=not-a-cursor').expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_LIST_QUERY', detail: 'Invalid list query: cursor' });
      expect(JSON.stringify(res.body)).not.toContain('not-a-cursor');
    });

    it('reads a team by its id, in any spelling, as the list tells it', async () => {
      await storeTeam(w.app, LETTERED_TEAM, w.productA, 2, [w.sam]); // an id with letters: its upper case is another text for the same id
      const admin = await world.productAdminOf(w.productA);
      const res = await read(admin, LETTERED_TEAM.toUpperCase()).expect(200);
      expect(teamSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({ id: LETTERED_TEAM, productId: w.productA, name: 'Lettered Team', level: 2, helpDesk: false, memberIds: [w.sam] });
      const listed = ((await list(admin, w.productA).expect(200)).body as Page).items.find((t) => t.id === LETTERED_TEAM);
      expect(listed).toMatchObject({ name: 'Lettered Team', memberIds: [w.sam] });
    });

    it('answers 404 TEAM_NOT_FOUND for a team that does not exist or is not an id, without repeating it', async () => {
      const admin = await world.productAdminOf(w.productA);
      expect(w.problem(await read(admin, UNKNOWN).expect(404))).toMatchObject({ code: 'TEAM_NOT_FOUND', status: 404 });
      const res = await read(admin, encodeURIComponent('ada@example.test')).expect(404);
      expect(w.problem(res).code).toBe('TEAM_NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });

    it('refuses everybody who is not a PRODUCT_ADMIN of the product of the team (403), as every other route on a team does', async () => {
      for (const who of await world.notAdminsOfA()) {
        expect(w.problem(await read(who, w.helpDeskA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect(w.problem(await list(who, w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect((await list(who, UNKNOWN).expect(403)).status).toBe(403); // no oracle for the products that exist
      }
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await list(await w.customer(), w.productA).expect(401);
      await read(w.service(w.serviceKeyA), w.helpDeskA).expect(401);
      await w.http.get(`/v1/products/${w.productA}/teams`).expect(401);
      await w.http.get(`/v1/teams/${w.helpDeskA}`).expect(401);
    });
  });
});
