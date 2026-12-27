import { bulletinBoardSchema, bulletinSchema, ticketActivityPageSchema, ticketBulkActionResultsSchema, ticketListSchema, ticketSearchPageSchema, ticketStatusCountsSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { AddTeamMember } from '../src/products/application/add-team-member.js';
import { configurationWorld } from './support/configuration-world.js';
import { helpDeskOf } from './support/help-desk.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { admin, adminOf, SECRET_BODY, SECRET_EMAIL, SECRET_NAME, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * The tickets linked to a bulletin of Shirase, through the real app (ADR-0173 §4, §5, §9): who links them, what is told of it, and how many there are for who may not see which.
 * Between organizations: `cross-tenant-routes`.
 */
describe('tickets through the app: the bulletin they are linked to', () => {
  const world = configurationWorld();
  const { w } = world;
  let login: string;
  let agile: string;
  let publisher: Headers;

  const post = async (route: string, body: object, status = 201) => (await w.as(w.http.post(route), world.owner).send(body).expect(status)).body as { id: string };
  /** A component that only the widget of this product shows. */
  const component = async (name: string, productId: string) => (await post('/v1/service-components', { name, visibility: { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: productId }] } })).id;

  beforeEach(async () => {
    await Promise.all(['service_catalogs', 'bulletins'].map((name) => w.connection.collection(name).deleteMany({})));
    [login, agile] = [await component('Ingreso', w.productA), await component('Ingreso a Agilice', w.productB)];
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Publisher' }));
    await w.as(w.http.put(`/v1/agents/${agentId}/bulletin-publisher`), world.owner).expect(204);
    publisher = { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
  });

  const draft = async (componentId = login) =>
    (await post('/v1/bulletins', { kind: 'INCIDENT', title: 'No se puede ingresar', components: [{ componentId, impact: 'DOWN' }], audience: { kind: 'ALL' }, startedAt: null, stage: 'INVESTIGATING', text: 'Lo estamos revisando.' })).id;
  const incident = async (componentId = login): Promise<string> => {
    const id = await draft(componentId);
    await post(`/v1/bulletins/${id}/publish`, { expectedVersion: 1 }, 200);
    return id;
  };
  const resolve = (id: string) => post(`/v1/bulletins/${id}/updates`, { expectedVersion: 2, stage: 'RESOLVED', text: 'Ya funciona.' }, 200);
  const open = async (key = w.serviceKeyA): Promise<string> => {
    const requester = { email: SECRET_EMAIL, displayName: SECRET_NAME };
    const { id } = (await w.as(w.http.post('/v1/tickets'), w.service(key)).send({ body: SECRET_BODY, requester }).expect(201)).body as { id: string };
    w.clock.advance({ minutes: 1 });
    return id;
  };
  const link = (who: Headers, ticketId: string, body: object) => w.as(w.http.put(`/v1/tickets/${ticketId}/bulletin`), who).send(body);
  const view = async (ticketId: string, who = w.agent(w.ada)) => (await w.as(w.http.get(`/v1/tickets/${ticketId}`), who).expect(200)).body as Record<string, unknown>;
  const history = async (ticketId: string) => ticketActivityPageSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body).items;
  const listed = async (query: string, who = w.agent(w.ada)) => ticketListSchema.parse((await w.as(w.http.get(`/v1/tickets?${query}`), who).expect(200)).body).items.map((ticket) => ticket.id);

  it('lets the help desk that owns the ticket link it, to another in its place and to none, telling each change once and nothing else of the ticket', async () => {
    const [ticketId, first, second] = [await open(), await incident(), await incident()];
    const { bulletinId, ...before } = await view(ticketId);
    expect(bulletinId).toBeNull();
    for (const to of [first, first, second.toUpperCase(), null, null]) {
      await link(w.agent(w.ada), ticketId, { bulletinId: to }).expect(204);
      expect(await view(ticketId)).toEqual({ ...before, bulletinId: to?.toLowerCase() ?? null });
    }
    await w.dispatcher.drain();
    expect((await history(ticketId)).map(({ type, actor, ...fact }) => [type, actor.id, 'bulletinId' in fact ? fact.bulletinId : undefined])).toEqual([
      ['BULLETIN_UNLINKED', w.ada, second],
      ['BULLETIN_LINKED', w.ada, second],
      ['BULLETIN_LINKED', w.ada, first],
      ['TICKET_OPENED', expect.any(String), undefined],
    ]);
    const trail = (await w.audit.listByAggregate('Ticket', ticketId)).filter((entry) => entry.eventType === 'ticketing.ticket-bulletin-changed');
    expect(trail.map((entry) => [entry.facts, entry.actor])).toEqual(
      [[first, null], [second, first], [null, second]].map(([to, from]) => [{ ticketId, productId: w.productA, bulletinId: to, previousBulletinId: from }, { type: 'AGENT', id: w.ada }]),
    );
  });

  it('refuses it to whoever sees the ticket from another team, hides the ticket from who does not see it, and takes no customer nor API key', async () => {
    const [ticketId, bulletinId] = [await open(), await incident()];
    for (const who of [w.grace, w.sam]) expect(w.problem(await link(w.agent(who), ticketId, { bulletinId }).expect(403)).code).toBe('TICKET_BULLETIN_NOT_ALLOWED');
    for (const who of [w.agent(w.bob), publisher, world.owner]) expect(w.problem(await link(who, ticketId, { bulletinId }).expect(404)).code).toBe('TICKET_NOT_FOUND');
    for (const who of [await w.customer(), w.service(w.serviceKeyA)]) await link(who, ticketId, { bulletinId }).expect(401);
    expect(await view(ticketId)).toMatchObject({ bulletinId: null });
  });

  it('takes a published bulletin, open or closed, and no draft, unknown one nor anything else; a discarded ticket is only unlinked', async () => {
    const [ticketId, closed, sketch] = [await open(), await incident(), await draft()];
    await resolve(closed);
    for (const bulletinId of [sketch, UNKNOWN]) expect(w.problem(await link(w.agent(w.ada), ticketId, { bulletinId }).expect(422)).code).toBe('BULLETIN_NOT_AVAILABLE');
    for (const body of [{}, { bulletinId: 'the outage' }, { bulletinId: closed, notify: true }]) expect(w.problem(await link(w.agent(w.ada), ticketId, body).expect(422)).code).toBe('VALIDATION_FAILED');
    await link(w.agent(w.ada), ticketId, { bulletinId: closed }).expect(204);
    await w.as(w.http.post(`/v1/tickets/${ticketId}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);
    expect(w.problem(await link(w.agent(w.ada), ticketId, { bulletinId: await incident() }).expect(409)).code).toBe('TICKET_NOT_MODIFIABLE');
    await link(w.agent(w.ada), ticketId, { bulletinId: null }).expect(204);
  });

  it('links the tickets of several products at once and says how many there are to whoever reads the bulletin, but which ones only to who sees them', async () => {
    // Ada attends in both products; Bob only in B.
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: w.ada, productId: w.productB, role: 'AGENT' }));
    expectOk(await w.app.get(AddTeamMember).execute({ actor: adminOf(w.productB), teamId: await helpDeskOf(w.app, w.productB), agentId: w.ada }));
    const [first, second, ofB, other, bulletinId] = [await open(), await open(), await open(w.serviceKeyB), await open(), await incident()];
    const ticketIds = [first, ofB, UNKNOWN, second];
    const res = await w.as(w.http.post('/v1/ticket-bulk-actions'), w.agent(w.ada)).send({ ticketIds, action: { type: 'LINK_BULLETIN', bulletinId } }).expect(200);
    expect(ticketBulkActionResultsSchema.parse(res.body).results.map(({ ticketId, outcome, code }) => [ticketId, outcome, code])).toEqual([
      [first, 'CHANGED', undefined], [ofB, 'CHANGED', undefined], [UNKNOWN, 'REFUSED', 'TICKET_NOT_FOUND'], [second, 'CHANGED', undefined],
    ]);

    expect(await listed(`bulletinId=${bulletinId}`)).toEqual([ofB, second, first]);
    expect(await listed(`bulletinId=${bulletinId.toUpperCase()}`, w.agent(w.bob))).toEqual([ofB]);
    expect(await listed('bulletinId=none')).toEqual([other]);
    const counts = ticketStatusCountsSchema.parse((await w.as(w.http.get(`/v1/tickets/status-counts?productId=${w.productA}&bulletinId=${bulletinId}`), w.agent(w.ada)).expect(200)).body).counts;
    expect(counts.reduce((total, { count }) => total + count, 0)).toBe(2);
    const search = async (filter: object) =>
      ticketSearchPageSchema.parse((await w.as(w.http.post('/v1/tickets/search'), w.agent(w.ada)).send({ q: SECRET_BODY.slice(0, 12), ...filter }).expect(200)).body).items.map((ticket) => ticket.id).sort();
    expect([await search({ bulletinId }), await search({ bulletinId: 'none' })]).toEqual([[first, second, ofB].sort(), [other]]);

    const linked = async (who: Headers) => {
      const { linkedTicketCount } = bulletinSchema.parse((await w.as(w.http.get(`/v1/bulletins/${bulletinId}`), who).expect(200)).body);
      const [row] = bulletinBoardSchema.parse((await w.as(w.http.get('/v1/bulletins'), who).expect(200)).body).open;
      return [linkedTicketCount, row?.linkedTicketCount];
    };
    expect([await linked(publisher), await linked(w.agent(w.bob))]).toEqual([[3, 3], [3, 3]]);
    await w.as(w.http.post(`/v1/tickets/${second}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);
    expect(await linked(publisher)).toEqual([2, 2]);
    expect(await listed(`bulletinId=${bulletinId}`, publisher)).toEqual([]);
  });

  // §4: «el ticket nace vinculado», and a bulletin keeps nobody from writing.
  it('opens the ticket of a customer linked to the bulletin they write for when their widget shows it, and unlinked otherwise', async () => {
    const [shown, ofAnother, sketch] = [await incident(), await incident(agile), await draft()];
    const customer = await w.customer();
    const write = async (bulletinId: string, who = customer): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), who).send({ body: SECRET_BODY, bulletinId }).expect(201)).body as { id: string }).id;
    const ticketId = await write(shown.toUpperCase());
    expect(await view(ticketId)).toMatchObject({ bulletinId: shown });
    const theirs = JSON.stringify([await view(ticketId, customer), (await w.as(w.http.get('/v1/me/tickets'), customer).expect(200)).body]);
    for (const secret of [shown, 'bulletin']) expect(theirs.toLowerCase(), secret).not.toContain(secret);
    await w.dispatcher.drain();
    expect((await history(ticketId)).map((entry) => [entry.type, entry.actor.type])).toEqual([['BULLETIN_LINKED', 'CONTACT'], ['TICKET_OPENED', 'CONTACT']]);

    for (const bulletinId of [ofAnother, sketch, UNKNOWN]) expect(await view(await write(bulletinId))).toMatchObject({ bulletinId: null });
    const bySystem = await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL }, bulletinId: shown }).expect(201);
    expect(await view((bySystem.body as { id: string }).id)).toMatchObject({ bulletinId: null });
  });
});
