import { teamCreatedSchema, teamListSchema, teamSchema } from '@tasuke/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { LETTERED_AGENT, LETTERED_PRODUCT, LETTERED_TEAM, storeAgent, storeProduct, storeTeam } from './support/lettered-ids.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { UNKNOWN, admin as platform } from './support/ticketing-world.js';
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

    it('refuses everybody who holds no role in the product of the team (403)', async () => {
      for (const who of await world.notMembersOfA()) {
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

  describe('the members of a team (PRODUCT_ADMIN of the product of the team)', () => {
    const add = (who: Headers, teamId: string, body: unknown) => w.as(w.http.post(`/v1/teams/${teamId}/members`), who).send(body as object);
    const remove = (who: Headers, teamId: string, agentId: string) => w.as(w.http.delete(`/v1/teams/${teamId}/members/${agentId}`), who);
    const membersOf = async (teamId: string): Promise<string[]> => ((await w.connection.collection('teams').findOne({ _id: toBinary(teamId) }))?.['members'] as never[]).map((m) => fromBinary(m));

    it('adds an agent of the product: 204, the team keeps it, and the audit says who and which team, never a name', async () => {
      const admin = await world.agentWith(w.productA, 'PRODUCT_ADMIN');
      await add(admin.headers, w.helpDeskA, { agentId: w.sam }).expect(204);
      expect(await membersOf(w.helpDeskA)).toEqual([w.ada, w.sam]);
      await w.dispatcher.drain();
      const entries = (await w.audit.listByAggregate('Team', w.helpDeskA)).filter((e) => e.facts['agentId'] === w.sam); // the world added its own members before
      expect(entries.map((e) => [e.eventType, e.facts, e.actor])).toEqual([
        ['products.team-member-added', { teamId: w.helpDeskA, productId: w.productA, agentId: w.sam }, { type: 'AGENT', id: admin.id }],
      ]);
      expect(JSON.stringify([entries, logs.lines])).not.toMatch(/Sam Supervisor|Product Admin/);
    });

    it('takes the ids in any spelling, and the team keeps the canonical one', async () => {
      await storeTeam(w.app, LETTERED_TEAM, w.productA, 2);
      await storeAgent(w.app, LETTERED_AGENT);
      expectOk(await w.app.get(GrantProductRole).execute({ actor: platform, agentId: LETTERED_AGENT, productId: w.productA, role: 'AGENT' }));
      const admin = await world.productAdminOf(w.productA);
      await add(admin, LETTERED_TEAM.toUpperCase(), { agentId: LETTERED_AGENT.toUpperCase() }).expect(204);
      expect(await membersOf(LETTERED_TEAM)).toEqual([LETTERED_AGENT]);
      await remove(admin, LETTERED_TEAM.toUpperCase(), LETTERED_AGENT.toUpperCase()).expect(204);
      expect(await membersOf(LETTERED_TEAM)).toEqual([]);
    });

    it('answers 409 TEAM_MEMBER_ALREADY_EXISTS for a member that is already there, writing nothing', async () => {
      const admin = await world.productAdminOf(w.productA);
      const outbox = await w.count('outbox');
      expect(w.problem(await add(admin, w.helpDeskA, { agentId: w.ada }).expect(409))).toMatchObject({ code: 'TEAM_MEMBER_ALREADY_EXISTS', status: 409 });
      expect(await w.count('outbox')).toBe(outbox);
    });

    it('answers 422 MEMBER_NOT_IN_PRODUCT for an agent of another product, one that does not exist and a well-formed id nobody holds: the same answer', async () => {
      const admin = await world.productAdminOf(w.productA);
      for (const agentId of [w.bob, UNKNOWN]) expect(w.problem(await add(admin, w.helpDeskA, { agentId }).expect(422)).code).toBe('MEMBER_NOT_IN_PRODUCT');
      expect(await membersOf(w.helpDeskA)).toEqual([w.ada]);
    });

    it.each([
      ['no agent', {}],
      ['an agent that is not an id', { agentId: 'ada@example.test' }],
      ['a team in the body', { agentId: UNKNOWN, teamId: UNKNOWN }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), without repeating it', async (_, bad) => {
      const res = await add(await world.productAdminOf(w.productA), w.helpDeskA, bad).expect(422);
      expect(w.problem(res).code).toBe('VALIDATION_FAILED');
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });

    it('removes a member: 204; 404 TEAM_MEMBER_NOT_FOUND for one that is not there, and TEAM_NOT_FOUND for a team that is not an id', async () => {
      const admin = await world.productAdminOf(w.productA);
      await remove(admin, w.helpDeskA, w.ada).expect(204);
      expect(await membersOf(w.helpDeskA)).toEqual([]);
      await w.dispatcher.drain();
      expect((await w.audit.listByAggregate('Team', w.helpDeskA)).filter((e) => e.eventType === 'products.team-member-removed').map((e) => [e.eventType, e.facts])).toEqual([['products.team-member-removed', { teamId: w.helpDeskA, productId: w.productA, agentId: w.ada }]]);
      expect(w.problem(await remove(admin, w.helpDeskA, w.ada).expect(404)).code).toBe('TEAM_MEMBER_NOT_FOUND');
      const res = await remove(admin, encodeURIComponent('ada@example.test'), w.ada).expect(404);
      expect(w.problem(res).code).toBe('TEAM_NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toContain('ada@example.test');
    });

    it('refuses everybody who is not a PRODUCT_ADMIN of the product of the team (403), the platform admin without a membership included, changing nothing', async () => {
      for (const who of await world.notAdminsOfA()) {
        expect(w.problem(await add(who, w.helpDeskA, { agentId: w.sam }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
        expect(w.problem(await remove(who, w.helpDeskA, w.ada).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      }
      expect(await membersOf(w.helpDeskA)).toEqual([w.ada]);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await add(await w.customer(), w.helpDeskA, { agentId: w.sam }).expect(401);
      await remove(w.service(w.serviceKeyA), w.helpDeskA, w.ada).expect(401);
      await w.http.post(`/v1/teams/${w.helpDeskA}/members`).send({ agentId: w.sam }).expect(401);
      await w.http.delete(`/v1/teams/${w.helpDeskA}/members/${w.ada}`).expect(401);
    });
  });

  describe('the level of a team (PRODUCT_ADMIN of the product of the team, ADR-0025)', () => {
    const change = (who: Headers, teamId: string, body: unknown) => w.as(w.http.put(`/v1/teams/${teamId}/level`), who).send(body as object);
    const specialists = async (admin: Headers): Promise<string> => ((await create(admin, w.productA, body({ name: 'Soporte 2', level: 3 })).expect(201)).body as { id: string }).id;
    const levelOf = async (teamId: string): Promise<number> => (await storedTeam(teamId))?.['level'] as number;

    it('moves a specialist team to another level: 204, audited with the old and the new level, and the same level writes nothing', async () => {
      const admin = await world.productAdminOf(w.productA);
      const team = await specialists(admin);
      await change(admin, team, { level: 4 }).expect(204);
      expect(await levelOf(team)).toBe(4);
      const outbox = await w.count('outbox');
      await change(admin, team, { level: 4 }).expect(204);
      expect(await w.count('outbox')).toBe(outbox);
      await w.dispatcher.drain();
      expect((await w.audit.listByAggregate('Team', team)).map((e) => [e.eventType, e.facts])).toContainEqual(['products.team-level-changed', { teamId: team, productId: w.productA, from: 3, to: 4 }]);
    });

    it('answers 409 HELP_DESK_ALREADY_EXISTS when the move is to level 1 and the product has a help desk', async () => {
      const admin = await world.productAdminOf(w.productA);
      const team = await specialists(admin);
      expect(w.problem(await change(admin, team, { level: 1 }).expect(409)).code).toBe('HELP_DESK_ALREADY_EXISTS');
      expect(await levelOf(team)).toBe(3);
    });

    it('answers 409 TEAM_OWNS_TICKETS when the help desk owns tickets and is moved from level 1, and moves it when it owns none', async () => {
      const admin = await world.productAdminOf(w.productA);
      await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: 'Help', requester: { email: 'jane@acme.example.com', displayName: 'Jane' } }).expect(201);
      expect(w.problem(await change(admin, w.helpDeskA, { level: 2 }).expect(409)).code).toBe('TEAM_OWNS_TICKETS');
      expect(await levelOf(w.helpDeskA)).toBe(1);
      const adminB = await world.productAdminOf(w.productB);
      const helpDeskB = ((await list(adminB, w.productB).expect(200)).body as Page).items[0]?.id as string;
      await change(adminB, helpDeskB, { level: 2 }).expect(204);
      expect(await levelOf(helpDeskB)).toBe(2);
    });

    it.each([
      ['no level', {}],
      ['a level of zero', { level: 0 }],
      ['a level that is text', { level: '2' }],
      ['a name in the body', { level: 2, name: 'Other' }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), changing nothing', async (_, bad) => {
      expect(w.problem(await change(await world.productAdminOf(w.productA), w.helpDeskA, bad).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(await levelOf(w.helpDeskA)).toBe(1);
    });

    it('answers 404 TEAM_NOT_FOUND for a team that does not exist or is not an id', async () => {
      const admin = await world.productAdminOf(w.productA);
      expect(w.problem(await change(admin, UNKNOWN, { level: 2 }).expect(404)).code).toBe('TEAM_NOT_FOUND');
      expect(w.problem(await change(admin, encodeURIComponent('ada@example.test'), { level: 2 }).expect(404)).code).toBe('TEAM_NOT_FOUND');
    });

    it('refuses everybody who is not a PRODUCT_ADMIN of the product of the team (403), the platform admin without a membership included', async () => {
      for (const who of await world.notAdminsOfA()) expect(w.problem(await change(who, w.helpDeskA, { level: 2 }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expect(await levelOf(w.helpDeskA)).toBe(1);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await change(await w.customer(), w.helpDeskA, { level: 2 }).expect(401);
      await change(w.service(w.serviceKeyA), w.helpDeskA, { level: 2 }).expect(401);
      await w.http.put(`/v1/teams/${w.helpDeskA}/level`).send({ level: 2 }).expect(401);
    });
  });

  describe('renaming a team (PRODUCT_ADMIN of the product of the team)', () => {
    const rename = (who: Headers, teamId: string, body: unknown) => w.as(w.http.put(`/v1/teams/${teamId}/name`), who).send(body as object);
    const nameOf = async (teamId: string): Promise<string> => (await storedTeam(teamId))?.['name'] as string;

    it('renames it: 204, members and level kept, audited with ids only; the same name writes nothing', async () => {
      const admin = await world.agentWith(w.productA, 'PRODUCT_ADMIN');
      const before = await storedTeam(w.helpDeskA);
      await rename(admin.headers, w.helpDeskA.toUpperCase(), { name: `  ${SECRET_TEAM_NAME} ` }).expect(204);
      expect(await storedTeam(w.helpDeskA)).toEqual({ ...before, name: SECRET_TEAM_NAME, version: (before?.['version'] as number) + 1 });
      expect(((await read(admin.headers, w.helpDeskA).expect(200)).body as { name: string }).name).toBe(SECRET_TEAM_NAME);
      const outbox = await w.count('outbox');
      await rename(admin.headers, w.helpDeskA, { name: SECRET_TEAM_NAME }).expect(204);
      expect(await w.count('outbox')).toBe(outbox);
      await w.dispatcher.drain();
      const entries = (await w.audit.listByAggregate('Team', w.helpDeskA)).filter((e) => e.eventType === 'products.team-renamed');
      expect(entries.map((e) => [e.facts, e.actor])).toEqual([[{ teamId: w.helpDeskA, productId: w.productA }, { type: 'AGENT', id: admin.id }]]);
      logs.expectLive();
      expect(JSON.stringify([logs.lines, await w.connection.collection('outbox').find().toArray(), await w.connection.collection('audit_entries').find().toArray()])).not.toContain(SECRET_TEAM_NAME);
    });

    it.each([
      ['no name', {}],
      ['a blank name', { name: ' ' }],
      ['a name of 101 characters', { name: 'x'.repeat(101) }],
      ['a level in the body', { name: 'Other', level: 2 }],
    ])('refuses %s as a body (422 VALIDATION_FAILED), changing nothing', async (_, bad) => {
      const before = await nameOf(w.helpDeskA);
      expect(w.problem(await rename(await world.productAdminOf(w.productA), w.helpDeskA, bad).expect(422)).code).toBe('VALIDATION_FAILED');
      expect(await nameOf(w.helpDeskA)).toBe(before);
    });

    it('answers 404 TEAM_NOT_FOUND for a team that does not exist or is not an id', async () => {
      const admin = await world.productAdminOf(w.productA);
      expect(w.problem(await rename(admin, UNKNOWN, { name: 'X' }).expect(404)).code).toBe('TEAM_NOT_FOUND');
      expect(w.problem(await rename(admin, encodeURIComponent('ada@example.test'), { name: 'X' }).expect(404)).code).toBe('TEAM_NOT_FOUND');
    });

    it('refuses everybody who is not a PRODUCT_ADMIN of the product of the team (403), the platform admin without a membership included', async () => {
      const before = await nameOf(w.helpDeskA);
      for (const who of await world.notAdminsOfA()) expect(w.problem(await rename(who, w.helpDeskA, { name: 'Hijacked' }).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expect(await nameOf(w.helpDeskA)).toBe(before);
    });

    it('is the agents\' alone: a customer token, an API key and no credentials are refused at the door (401)', async () => {
      await rename(await w.customer(), w.helpDeskA, { name: 'X' }).expect(401);
      await rename(w.service(w.serviceKeyA), w.helpDeskA, { name: 'X' }).expect(401);
      await w.http.put(`/v1/teams/${w.helpDeskA}/name`).send({ name: 'X' }).expect(401);
    });
  });
});
