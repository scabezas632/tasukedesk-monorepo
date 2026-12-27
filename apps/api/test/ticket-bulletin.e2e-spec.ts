import { bulletinBoardSchema, bulletinSchema, commonReplySchema, commonReplySentSchema, ticketActivityPageSchema, ticketBulkActionResultsSchema, ticketListSchema, ticketSearchPageSchema, ticketStatusCountsSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { CreatePersonalAccessToken } from '../src/identity/application/create-personal-access-token.js';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { ConfigurePersonalAccessTokensSetting } from '../src/installation/application/personal-access-tokens-setting.js';
import { AddTeamMember } from '../src/products/application/add-team-member.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import type { ProductRole } from '../src/shared/kernel/actor-ref.js';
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
  const world = configurationWorld({ scheduler: { enabled: false } }); // the runner is driven by hand, on the fake clock
  const { w } = world;
  let login: string;
  let agile: string;
  let publisher: Headers;

  const post = async (route: string, body: object, status = 201) => (await w.as(w.http.post(route), world.owner).send(body).expect(status)).body as { id: string };
  /** A component that only the widget of this product shows. */
  const component = async (name: string, productId: string) => (await post('/v1/service-components', { name, visibility: { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: productId }] } })).id;

  beforeEach(async () => {
    await Promise.all(['service_catalogs', 'bulletins', 'common_replies', 'scheduled_tasks'].map((name) => w.connection.collection(name).deleteMany({})));
    [login, agile] = [await component('Ingreso', w.productA), await component('Ingreso a Agilice', w.productB)];
    const agentId = await register();
    await w.as(w.http.put(`/v1/agents/${agentId}/bulletin-publisher`), world.owner).expect(204);
    publisher = await tokenOf(agentId);
  });

  const register = async () => expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Somebody' })).agentId;
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  /** Ada attends in both products; Bob only in B. */
  const adaInBoth = async () => {
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: w.ada, productId: w.productB, role: 'AGENT' }));
    expectOk(await w.app.get(AddTeamMember).execute({ actor: adminOf(w.productB), teamId: await helpDeskOf(w.app, w.productB), agentId: w.ada }));
  };

  const draft = async (componentId = login, audience: object = { kind: 'ALL' }) =>
    (await post('/v1/bulletins', { kind: 'INCIDENT', title: 'No se puede ingresar', components: [{ componentId, impact: 'DOWN' }], audience, startedAt: null, stage: 'INVESTIGATING', text: 'Lo estamos revisando.' })).id;
  const publish = async (id: string): Promise<string> => {
    await post(`/v1/bulletins/${id}/publish`, { expectedVersion: 1 }, 200);
    return id;
  };
  const incident = async (componentId = login, audience?: object) => publish(await draft(componentId, audience));
  const resolve = (id: string) => post(`/v1/bulletins/${id}/updates`, { expectedVersion: 2, stage: 'RESOLVED', text: 'Ya funciona.' }, 200);
  const open = async (key = w.serviceKeyA): Promise<string> => {
    const requester = { email: SECRET_EMAIL, displayName: SECRET_NAME };
    const { id } = (await w.as(w.http.post('/v1/tickets'), w.service(key)).send({ body: SECRET_BODY, requester }).expect(201)).body as { id: string };
    w.clock.advance({ minutes: 1 });
    return id;
  };
  const link = (who: Headers, ticketId: string, body: object) => w.as(w.http.put(`/v1/tickets/${ticketId}/bulletin`), who).send(body);
  const linkedTo = async (bulletinId: string): Promise<string> => {
    const ticketId = await open();
    await link(w.agent(w.ada), ticketId, { bulletinId }).expect(204);
    return ticketId;
  };
  const move = async (ticketId: string, ...categories: string[]) => {
    for (const category of categories) await w.as(w.http.post('/v1/ticket-bulk-actions'), w.agent(w.ada)).send({ ticketIds: [ticketId], action: { type: 'SET_STATUS_CATEGORY', category } }).expect(200);
  };
  const discard = (ticketId: string) => w.as(w.http.post(`/v1/tickets/${ticketId}/discard`), w.agent(w.ada)).send({ reason: 'SPAM' }).expect(200);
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

  it('refuses a reader, a product administrator and the personal token of who may not, writing nothing, and takes the one of who may', async () => {
    const [ticketId, bulletinId] = [await open(), await incident()];
    const withRole = async (role: ProductRole) => {
      const agentId = await register();
      expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId, productId: w.productA, role }));
      return tokenOf(agentId);
    };
    expectOk(await w.app.get(ConfigurePersonalAccessTokensSetting).execute({ actor: admin, enabled: true }));
    const personal = async (agentId: string): Promise<Headers> => ({
      Authorization: `Bearer ${expectOk(await w.app.get(CreatePersonalAccessToken).execute({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], teamIds: [] }, name: 'script' })).token}`,
    });
    const refused = [await withRole('VIEWER'), await withRole('PRODUCT_ADMIN'), await personal(w.grace)];
    await w.dispatcher.drain();
    const stored = async () => [await w.stored(ticketId), await w.count('outbox'), await w.count('audit_entries')];
    const before = await stored();
    for (const who of refused) for (const to of [bulletinId, null]) expect(w.problem(await link(who, ticketId, { bulletinId: to }).expect(403)).code).toBe('TICKET_BULLETIN_NOT_ALLOWED');
    expect(await stored()).toEqual(before);
    await link(await personal(w.ada), ticketId, { bulletinId }).expect(204);
  });

  it('writes only the link and the version of the ticket, and only takes it away from a closed one', async () => {
    const [ticketId, first, second] = [await open(), await incident(), await incident()];
    await w.dispatcher.drain();
    const stored = async () => (await w.stored(ticketId)) as Record<string, unknown>;
    const others = async () => [await w.count('messages'), await w.count('scheduled_tasks')];
    const [before, counted] = [await stored(), await others()];
    await link(w.agent(w.ada), ticketId, { bulletinId: first }).expect(204);
    await w.dispatcher.drain();
    const after = await stored();
    expect(Object.keys(after).filter((key) => JSON.stringify(after[key]) !== JSON.stringify(before[key])).sort()).toEqual(['bulletinId', 'version']);
    expect(await others()).toEqual(counted);
    for (const category of ['OPEN', 'SOLVED', 'CLOSED']) {
      await w.as(w.http.post('/v1/ticket-bulk-actions'), w.agent(w.ada)).send({ ticketIds: [ticketId], action: { type: 'SET_STATUS_CATEGORY', category } }).expect(200);
    }
    expect(w.problem(await link(w.agent(w.ada), ticketId, { bulletinId: second }).expect(409)).code).toBe('TICKET_NOT_MODIFIABLE');
    await link(w.agent(w.ada), ticketId, { bulletinId: null }).expect(204);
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
    await adaInBoth();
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

  it('counts a case moved to another product once, with its link in the new ticket, and gives none to the ticket split off another', async () => {
    await adaInBoth();
    const [moved, split, bulletinId] = [await open(), await open(), await incident()];
    for (const ticketId of [moved, split]) await link(w.agent(w.ada), ticketId, { bulletinId }).expect(204);
    const count = async () => bulletinSchema.parse((await w.as(w.http.get(`/v1/bulletins/${bulletinId}`), publisher).expect(200)).body).linkedTicketCount;

    const [message] = await w.connection.collection('messages').find({ ticketId: toBinary(split) }).toArray();
    const splitOff = (await w.as(w.http.post(`/v1/tickets/${split}/messages/${fromBinary(message!['_id'] as never)}/split`), w.agent(w.ada)).send({}).expect(201)).body as { id: string };
    expect(await view(splitOff.id)).toMatchObject({ bulletinId: null });
    expect(await count()).toBe(2);

    const { toTicketId } = (await w.as(w.http.post(`/v1/tickets/${moved}/product-move`), w.agent(w.ada)).send({ productId: w.productB, reason: 'Es de otro producto' }).expect(200)).body as { toTicketId: string };
    expect(await view(toTicketId)).toMatchObject({ bulletinId });
    expect(await count()).toBe(2);
    expect((await listed(`bulletinId=${bulletinId}`)).sort()).toEqual([toTicketId, split].sort());
  });

  // §5: «La respuesta común suma un grupo: los tickets de un producto vinculados a un comunicado.»
  it('answers the linked tickets of a product together, from one of them, and says to whoever reads the bulletin how many each product has', async () => {
    const [first, second, ofB, other, bulletinId, another] = [await open(), await open(), await open(w.serviceKeyB), await open(), await incident(), await incident()];
    for (const ticketId of [first, second]) await link(w.agent(w.ada), ticketId, { bulletinId }).expect(204);
    await link(w.agent(w.bob), ofB, { bulletinId }).expect(204);
    await link(w.agent(w.ada), other, { bulletinId: another }).expect(204);
    const send = (ticketIds: string[], from = first, who = w.agent(w.ada), group: object = { kind: 'BULLETIN', bulletinId, ticketId: from }) =>
      w.as(w.http.post('/v1/common-replies'), who).send({ group, ticketIds, body: 'Ya funciona.' });

    const products = async (who: Headers) => bulletinSchema.parse((await w.as(w.http.get(`/v1/bulletins/${bulletinId}`), who).expect(200)).body).linkedProducts;
    const ofEach = [{ productId: w.productA, productName: 'Product AAA', count: 2, openCount: 2 }, { productId: w.productB, productName: 'Product BBB', count: 1, openCount: 1 }];
    for (const who of [publisher, w.agent(w.bob)]) expect(await products(who)).toEqual(ofEach);

    for (const chosen of [[first, ofB], [first, other], [first, UNKNOWN]])
      expect(w.problem(await send(chosen).expect(409))).toMatchObject({ code: 'COMMON_REPLY_TICKETS_REFUSED', field: 'ticketIds', reason: 'NOT_IN_GROUP' });
    expect(w.problem(await send([other], other).expect(404)).code).toBe('COMMON_REPLY_GROUP_NOT_FOUND');
    for (const [from, who] of [[ofB, w.agent(w.ada)], [first, w.agent(w.bob)], [first, publisher]] as const) expect(w.problem(await send([from], from, who).expect(404)).code).toBe('TICKET_NOT_FOUND');
    for (const who of [w.grace, w.sam]) expect(w.problem(await send([first], first, w.agent(who)).expect(403)).code).toBe('COMMON_REPLY_NOT_ALLOWED');
    for (const group of [{ kind: 'BULLETIN', bulletinId }, { kind: 'BULLETIN', ticketId: first }]) expect(w.problem(await send([first], first, w.agent(w.ada), group).expect(422)).code).toBe('VALIDATION_FAILED');

    const { id } = commonReplySentSchema.parse((await send([second, first], first.toUpperCase()).expect(201)).body);
    const sent = commonReplySchema.parse((await w.as(w.http.get(`/v1/common-replies/${id}`), w.agent(w.ada)).expect(200)).body);
    expect(sent.group).toEqual({ kind: 'BULLETIN', bulletinId, ticketId: first });
    expect(sent.tickets.map(({ ticketId }) => ticketId).sort()).toEqual([first, second].sort());
  });

  it('counts as open every linked ticket that is neither solved nor closed, and no discarded one until it is restored', async () => {
    const bulletinId = await incident();
    for (const path of [[], ['OPEN'], ['OPEN', 'WAITING_CUSTOMER'], ['OPEN', 'ON_HOLD'], ['OPEN', 'SOLVED'], ['OPEN', 'SOLVED', 'CLOSED']]) await move(await linkedTo(bulletinId), ...path);
    const gone = await linkedTo(bulletinId);
    const counts = async () => bulletinSchema.parse((await w.as(w.http.get(`/v1/bulletins/${bulletinId}`), publisher).expect(200)).body).linkedProducts.map(({ count, openCount }) => [count, openCount]);
    await discard(gone);
    expect(await counts()).toEqual([[6, 4]]);
    await w.as(w.http.post(`/v1/tickets/${gone}/restore`), w.agent(w.ada)).send({}).expect(200);
    expect(await counts()).toEqual([[7, 5]]);
  });

  // ADR-0076 §4: who can no longer be answered is left out with its reason. Unlinking a ticket after the reply was asked for takes it from nobody, as unrelating one does not.
  it('goes on with a common reply when a ticket of it is discarded or closed meanwhile, and answers the one unlinked since', async () => {
    const bulletinId = await incident();
    const [origin, unlinked, gone, closed] = [await linkedTo(bulletinId), await linkedTo(bulletinId), await linkedTo(bulletinId), await linkedTo(bulletinId)];
    const sent = await w.as(w.http.post('/v1/common-replies'), w.agent(w.ada)).send({ group: { kind: 'BULLETIN', bulletinId, ticketId: origin }, ticketIds: [origin, unlinked, gone, closed], body: 'Ya funciona.' }).expect(201);
    await link(w.agent(w.ada), unlinked, { bulletinId: null }).expect(204);
    await discard(gone);
    await move(closed, 'OPEN', 'SOLVED', 'CLOSED');
    await w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();
    const { id } = commonReplySentSchema.parse(sent.body);
    const { tickets } = commonReplySchema.parse((await w.as(w.http.get(`/v1/common-replies/${id}`), w.agent(w.ada)).expect(200)).body);
    const outcome = new Map(tickets.map(({ ticketId, status, code }) => [ticketId, [status, code]]));
    expect([origin, unlinked, gone, closed].map((ticketId) => outcome.get(ticketId))).toEqual([
      ['PREPARED', null], ['PREPARED', null], ['SKIPPED', 'TICKET_NOT_MODIFIABLE'], ['SKIPPED', 'TICKET_NOT_MODIFIABLE'],
    ]);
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
    expect(w.problem(await w.as(w.http.post('/v1/tickets'), customer).send({ body: SECRET_BODY, bulletinId: 'the outage' }).expect(422)).code).toBe('VALIDATION_FAILED');
    const bySystem = await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL }, bulletinId: shown }).expect(201);
    expect(await view((bySystem.body as { id: string }).id)).toMatchObject({ bulletinId: null });
  });

  it('links the ticket of a customer only when their company and the day let their widget show the bulletin', async () => {
    const north = (await post('/v1/companies', { name: 'Norte' })).id;
    const at = (hours: number) => new Date(w.clock.now().getTime() + hours * 3_600_000).toISOString();
    const maintenance = async (visibleFrom: string | null) => {
      const schedule = { startsAt: at(48), endsAt: at(50), visibleFrom };
      return publish((await post('/v1/bulletins', { kind: 'MAINTENANCE', title: 'Mantención', components: [{ componentId: login }], audience: { kind: 'ALL' }, schedule, text: 'Cambio de servidor.' })).id);
    };
    const [ofNorth, planned, later] = [await incident(login, { kind: 'SOME', companyIds: [north] }), await maintenance(null), await maintenance(at(24))];
    const born = async (sub: string, bulletinId: string, claims: object = {}) => {
      const customer = await w.customer({ sub, email: `${sub}@example.test`, ...claims });
      const { id } = (await w.as(w.http.post('/v1/tickets'), customer).send({ body: SECRET_BODY, bulletinId }).expect(201)).body as { id: string };
      return (await view(id))['bulletinId'];
    };
    expect(await born('ana', ofNorth, { company: 'Norte' })).toBe(ofNorth);
    expect(await born('beto', ofNorth)).toBeNull();
    expect(await born('carla', planned)).toBe(planned);
    expect(await born('dora', later)).toBeNull();
  });
});
