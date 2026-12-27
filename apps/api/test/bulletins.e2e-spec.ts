import { accountNoticeListSchema, bulletinAffectedContactPageSchema, bulletinBoardSchema, bulletinCreatedSchema, bulletinPageSchema, bulletinSavedSchema, bulletinSchema, componentGroupCreatedSchema, serviceCatalogSchema, serviceComponentCreatedSchema } from '@tasuke/contracts';
import type { Bulletin } from '@tasuke/contracts';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { CreatePersonalAccessToken } from '../src/identity/application/create-personal-access-token.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { ConfigurePersonalAccessTokensSetting } from '../src/installation/application/personal-access-tokens-setting.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { configurationWorld } from './support/configuration-world.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { admin, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * The bulletins of Shirase through the real app (ADR-0173 §2, §3, §9), as the agents work them. What another organization sees and changes is `cross-tenant-routes`.
 */
describe('incidents and maintenances through the app: /v1/bulletins', () => {
  const world = configurationWorld({ scheduler: { enabled: false } });
  const { w } = world;
  const bulletins = '/v1/bulletins';
  let login: string;
  let publisher: Headers;

  beforeEach(async () => {
    await Promise.all(['service_catalogs', 'bulletins', 'scheduled_tasks', 'agent_notifications'].map((name) => w.connection.collection(name).deleteMany({})));
    const group = componentGroupCreatedSchema.parse(
      (await w.as(w.http.post('/v1/component-groups'), world.owner).send({ name: 'iBuilder', visibility: { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: w.productA }] } }).expect(201)).body,
    ).id;
    login = serviceComponentCreatedSchema.parse((await w.as(w.http.post('/v1/service-components'), world.owner).send({ name: 'Ingreso', groupId: group }).expect(201)).body).id;
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Publisher' }));
    await w.as(w.http.put(`/v1/agents/${agentId}/bulletin-publisher`), world.owner).expect(204);
    publisher = { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
  });

  const draft = (over: object = {}) => ({ kind: 'INCIDENT', title: 'No se puede ingresar', components: [{ componentId: login, impact: 'DOWN' }], audience: { kind: 'ALL' }, startedAt: null, stage: 'INVESTIGATING', text: 'Estamos revisando.', ...over });
  const create = async (who: Headers, over: object = {}): Promise<string> => bulletinCreatedSchema.parse((await w.as(w.http.post(bulletins), who).send(draft(over)).expect(201)).body).id;
  const send = (path: string, body: object, status = 200, who = publisher) => w.as(w.http.post(`${bulletins}/${path}`), who).send(body).expect(status);
  const read = async (id: string): Promise<Bulletin> => bulletinSchema.parse((await w.as(w.http.get(`${bulletins}/${id}`), publisher).expect(200)).body);
  const board = async (who = publisher) => bulletinBoardSchema.parse((await w.as(w.http.get(bulletins), who).expect(200)).body);
  const loginState = async () => serviceCatalogSchema.parse((await w.as(w.http.get('/v1/service-components'), publisher).expect(200)).body).groups[0];

  it('takes an incident from the draft of an agent to its resolution by a Publicador, with an audit entry for each step', async () => {
    const id = await create(w.agent(w.ada), { components: [], text: '' });
    expect((await send(`${id}/publish`, { expectedVersion: 1 }, 422)).body).toMatchObject({ code: 'BULLETIN_INCOMPLETE', missing: ['components', 'text'] });
    await w.as(w.http.put(`${bulletins}/${id}/draft`), w.agent(w.ada)).send({ expectedVersion: 1, ...draft() }).expect(200);
    expect((await loginState())?.state).toBe('OPERATIONAL');

    expect(bulletinSavedSchema.parse((await send(`${id}/publish`, { expectedVersion: 2 })).body)).toEqual({ version: 3 });
    expect((await loginState())?.components[0]?.state).toBe('DOWN');
    const published = await read(id);
    expect(published).toMatchObject({ stage: 'INVESTIGATING', draftText: null, components: [{ name: 'Ingreso', groupName: 'iBuilder', impact: 'DOWN' }], updates: [{ author: { displayName: 'Publisher' }, editedAt: null }] });
    expect(published.widgets.filter((widget) => widget.componentIds.length > 0).map((widget) => widget.id)).toEqual([w.productA]);

    await send(`${id}/updates`, { expectedVersion: 3, stage: 'IDENTIFIED', text: 'Ya sabemos qué es.' });
    const [first] = published.updates;
    await w.as(w.http.put(`${bulletins}/${id}/updates/${first?.id}`), publisher).send({ expectedVersion: 4, text: 'Lo estamos revisando.' }).expect(200);
    await w.as(w.http.put(`${bulletins}/${id}`), publisher).send({ expectedVersion: 5, kind: 'INCIDENT', title: 'Problemas para ingresar', components: [{ componentId: login, impact: 'DEGRADED' }], audience: { kind: 'ALL' } }).expect(200);
    await send(`${id}/updates`, { expectedVersion: 6, stage: 'RESOLVED', text: 'Ya funciona.' });
    const closed = await read(id);
    expect([closed.title, closed.updates.map((u) => [u.stage, u.text, u.editedAt !== null])]).toEqual([
      'Problemas para ingresar',
      [['INVESTIGATING', 'Lo estamos revisando.', true], ['IDENTIFIED', 'Ya sabemos qué es.', false], ['RESOLVED', 'Ya funciona.', false]],
    ]);
    expect((await loginState())?.state).toBe('OPERATIONAL');
    expect(await board()).toMatchObject({ open: [], drafts: [], closedCount: 1 });
    expect(bulletinPageSchema.parse((await w.as(w.http.get(`${bulletins}/closed?limit=1`), publisher).expect(200)).body)).toMatchObject({ items: [{ id, lastUpdate: { text: 'Ya funciona.' } }], nextCursor: null });

    await w.dispatcher.drain();
    const audited = await w.connection.collection('audit_entries').find({ aggregateType: 'Bulletin' }).sort({ occurredAt: 1, _id: 1 }).toArray();
    expect(audited.map((entry) => entry.eventType as string)).toEqual(['bulletins.bulletin-published', 'bulletins.bulletin-updated', 'bulletins.update-corrected', 'bulletins.bulletin-changed', 'bulletins.bulletin-updated', 'bulletins.bulletin-closed']);
    expect(JSON.stringify(audited)).not.toMatch(/ingresar|revisando|funciona/i); // ids and stages, never what was written
  });

  // ADR-0173 §2, §3: no hour changes its stage, and what stops on purpose is not what fails.
  it('takes a maintenance from its plan to its end, moving its hours on the way', async () => {
    const at = (hours: number) => new Date(w.clock.now().getTime() + hours * 3_600_000).toISOString();
    const schedule = { startsAt: at(48), endsAt: at(50), visibleFrom: null };
    const maintenance = { kind: 'MAINTENANCE', title: 'Mantención de ingreso', components: [{ componentId: login }], audience: { kind: 'ALL' }, schedule };
    const text = 'Vamos a cambiar el servidor.';
    const id = bulletinCreatedSchema.parse(
      (await w.as(w.http.post(bulletins), publisher).send({ ...maintenance, schedule: { startsAt: null, endsAt: null, visibleFrom: null }, text }).expect(201)).body,
    ).id;
    expect((await send(`${id}/publish`, { expectedVersion: 1 }, 422)).body).toMatchObject({ code: 'BULLETIN_INCOMPLETE', missing: ['startsAt', 'endsAt'] });
    const save = (over: object, status: number) => w.as(w.http.put(`${bulletins}/${id}/draft`), publisher).send({ expectedVersion: 1, ...maintenance, text, ...over }).expect(status);
    expect(w.problem(await save({ schedule: { ...schedule, endsAt: schedule.startsAt } }, 422))).toMatchObject({ code: 'INVALID_BULLETIN_DATA', field: 'endsAt' });
    await save({}, 200);
    await send(`${id}/publish`, { expectedVersion: 2 });
    expect(await read(id)).toMatchObject({ kind: 'MAINTENANCE', stage: 'SCHEDULED', startedAt: null, schedule, components: [{ name: 'Ingreso', impact: null }] });
    expect((await loginState())?.state).toBe('OPERATIONAL');

    const moved = { ...schedule, endsAt: at(51) };
    const move = (hours: object, status: number) => w.as(w.http.put(`${bulletins}/${id}`), publisher).send({ expectedVersion: 3, ...maintenance, schedule: hours }).expect(status);
    expect(w.problem(await move({ ...schedule, startsAt: at(-2), endsAt: at(-1) }, 422))).toMatchObject({ code: 'INVALID_BULLETIN_DATA', field: 'endsAt' });
    await move(moved, 200);
    expect(w.problem(await send(`${id}/updates`, { expectedVersion: 4, stage: 'IDENTIFIED', text: 'x' }, 422))).toMatchObject({ code: 'INVALID_BULLETIN_DATA', field: 'stage' });
    await send(`${id}/updates`, { expectedVersion: 4, stage: 'IN_PROGRESS', text: 'Empezamos.' });
    expect([(await loginState())?.state, (await board()).open.map((b) => b.schedule)]).toEqual(['MAINTENANCE', [moved]]);
    await send(`${id}/updates`, { expectedVersion: 5, stage: 'FINISHED', text: 'Terminamos.' });
    expect([(await loginState())?.state, (await board()).closedCount]).toEqual(['OPERATIONAL', 1]);
  });

  // Golden rule 7: what was written stays in the bulletin and in the notice of the bell.
  it('reminds who published a maintenance when it had to begin and when it had to end, and changes nothing by itself', async () => {
    const logs = captureLogs();
    logs.start();
    onTestFinished(() => void vi.restoreAllMocks());
    const after = (minutes: number) => new Date(w.clock.now().getTime() + minutes * 60_000).toISOString();
    const schedule = { startsAt: after(5), endsAt: after(10), visibleFrom: null };
    const id = bulletinCreatedSchema.parse(
      (await w.as(w.http.post(bulletins), publisher).send({ kind: 'MAINTENANCE', title: 'Mantención de ingreso', components: [{ componentId: login }], audience: { kind: 'ALL' }, schedule, text: 'Vamos a cambiar el servidor.' }).expect(201)).body,
    ).id;
    await send(`${id}/publish`, { expectedVersion: 1 });
    const noticesOf = async (who: Headers) => accountNoticeListSchema.parse((await w.as(w.http.get('/v1/me/account-notices'), who).expect(200)).body).items.map(({ kind, maintenance }) => ({ kind, maintenance }));
    const due = (moment: string) => ({ kind: 'MAINTENANCE_DUE', maintenance: { bulletinId: id, title: 'Mantención de ingreso', moment } });
    const runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
    await runner.runDue();
    expect(await noticesOf(publisher)).toEqual([]);

    w.clock.advance({ minutes: 5 });
    await runner.runDue();
    expect(await noticesOf(publisher)).toEqual([due('START')]);
    w.clock.advance({ minutes: 5 });
    await runner.runDue();
    expect(await noticesOf(publisher)).toEqual([due('END'), due('START')]);
    expect(await noticesOf(world.owner)).toEqual([]);
    expect((await read(id)).stage).toBe('SCHEDULED');

    await w.dispatcher.drain();
    const kept = await Promise.all(['outbox', 'audit_entries', 'scheduled_tasks'].map((name) => w.connection.collection(name).find().toArray()));
    logs.expectLive();
    expect(kept.map((documents) => documents.length > 0)).toEqual([true, true, true]);
    expect(JSON.stringify([kept, logs.lines])).not.toMatch(/ingreso|servidor/i);
  });

  // ADR-0173 §10: «Quiénes son lo ve solo la mesa de ayuda del producto que conoce a ese contacto; los demás ven la cantidad. Se borra 90 días después del cierre».
  it('tells everybody how many customers it happens to, and who they are to the help desk that knows them, until it forgets them', async () => {
    const id = await create(publisher);
    await send(`${id}/publish`, { expectedVersion: 1 });
    const ana = await w.customer({ sub: 'ana', email: 'ana@example.test', name: 'Ana Rojas' });
    await w.as(w.http.put(`/v1/me/bulletins/${id}/affected`), ana).expect(204);
    const who = (headers: Headers, status = 200, query = '') => w.as(w.http.get(`${bulletins}/${id}/affected-contacts${query}`), headers).expect(status);
    const people = async (headers: Headers) => bulletinAffectedContactPageSchema.parse((await who(headers)).body);
    const deskOfA = w.agent(w.ada);
    const answer = await who(deskOfA);
    expect(answer.body).toEqual({ total: 1, others: 0, items: [{ contactId: expect.any(String) as string, displayName: 'Ana Rojas', companyName: null, at: w.clock.now().toISOString() }], nextCursor: null });
    expect(await people(w.agent(w.bob))).toEqual({ total: 0, others: 1, items: [], nextCursor: null }); // the help desk of another product, which does not know her
    for (const other of [w.agent(w.grace), w.agent(w.sam), await world.productAdminOf(w.productA), publisher, world.owner]) expect(w.problem(await who(other, 403)).code).toBe('BULLETIN_NOT_ALLOWED');
    expect(w.problem(await who(deskOfA, 422, '?cursor=x')).code).toBe('INVALID_LIST_QUERY');
    const seesThem = async (headers: Headers) => bulletinSchema.parse((await w.as(w.http.get(`${bulletins}/${id}`), headers).expect(200)).body).canSeeAffected;
    expect([await seesThem(deskOfA), await seesThem(publisher), (await board()).open[0]?.affectedCount]).toEqual([true, false, 1]);

    await send(`${id}/updates`, { expectedVersion: 2, stage: 'RESOLVED', text: 'Ya funciona.' });
    const tasks = w.connection.collection('scheduled_tasks');
    const forgetting = { type: 'bulletins.forget-affected' };
    const day = new Date(w.clock.now().getTime() + 90 * 86_400_000);
    const plannedFor = async () => (await tasks.findOne(forgetting))?.['runAt'] as Date;
    const known = () => w.connection.collection('contacts').countDocuments({ 'affectedBy.0': { $exists: true } });
    const runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
    expect(await plannedFor()).toEqual(day);
    await tasks.updateOne(forgetting, { $set: { runAt: w.clock.now() } });
    await runner.runDue(); // whatever makes it run before, it waits for that day
    expect([await plannedFor(), (await people(deskOfA)).total]).toEqual([day, 1]);
    w.clock.advance({ minutes: 90 * 24 * 60 });
    await runner.runDue();
    expect([await known(), (await w.connection.collection('bulletins').findOne({}))?.['affectedTotal']]).toEqual([0, 1]);
  });

  it('answers each refusal with its code', async () => {
    const [sketch, open] = [await create(publisher), await create(publisher)];
    await send(`${open}/publish`, { expectedVersion: 1 });
    const code = async (path: string, body: object, status: number) => w.problem(await send(path, body, status)).code;
    const update = { stage: 'IDENTIFIED', text: 'x' };
    expect(await code(`${open}/publish`, { expectedVersion: 1 }, 409)).toBe('CONCURRENT_MODIFICATION');
    expect(await code(`${open}/publish`, { expectedVersion: 2 }, 409)).toBe('BULLETIN_PUBLISHED');
    expect(await code(`${open}/discard`, { expectedVersion: 2 }, 409)).toBe('BULLETIN_PUBLISHED');
    expect(await code(`${sketch}/updates`, { expectedVersion: 1, ...update }, 409)).toBe('BULLETIN_NOT_PUBLISHED');
    expect(await code(`${UNKNOWN}/publish`, { expectedVersion: 1 }, 404)).toBe('BULLETIN_NOT_FOUND');
    expect(w.problem(await w.as(w.http.put(`${bulletins}/${open}/updates/not-an-id`), publisher).send({ expectedVersion: 2, text: 'x' }).expect(404)).code).toBe('BULLETIN_UPDATE_NOT_FOUND');
    expect(w.problem(await w.as(w.http.post(bulletins), publisher).send(draft({ components: [{ componentId: UNKNOWN, impact: 'DOWN' }] })).expect(422))).toMatchObject({ code: 'INVALID_BULLETIN_DATA', field: 'components' });
    await send(`${open}/updates`, { expectedVersion: 2, stage: 'RESOLVED', text: 'Listo' });
    expect(await code(`${open}/updates`, { expectedVersion: 3, ...update }, 409)).toBe('BULLETIN_CLOSED');
    await send(`${sketch}/discard`, { expectedVersion: 1 }, 204);
    expect(await code(`${sketch}/discard`, { expectedVersion: 2 }, 409)).toBe('BULLETIN_DISCARDED');
  });

  it('keeps a discarded draft in the history as it was, out of the reach of the customers', async () => {
    const id = await create(publisher);
    await send(`${id}/discard`, { expectedVersion: 1 }, 204);
    expect(await board()).toMatchObject({ open: [], drafts: [], closedCount: 0, discardedCount: 1 });
    const page = async (which: string) => bulletinPageSchema.parse((await w.as(w.http.get(`${bulletins}/${which}`), publisher).expect(200)).body).items;
    const discarded = { at: w.clock.now().toISOString(), by: { agentId: expect.any(String) as string, displayName: 'Publisher' }, into: null };
    expect([await page('closed'), await page('discarded')]).toEqual([[], [expect.objectContaining({ id, publishedAt: null, lastUpdate: null, discarded })]]);
    expect(await read(id)).toMatchObject({ version: 2, draftText: draft().text, discarded });
    expect((await loginState())?.state).toBe('OPERATIONAL');
  });

  it('lets each role do its part only', async () => {
    const id = await create(publisher);
    const viewer = (await world.agentWith(w.productA, 'VIEWER')).headers;
    const productAdmin = await world.productAdminOf(w.productA);
    expect((await board(viewer)).drafts).toHaveLength(1);
    expect(w.problem(await w.as(w.http.post(bulletins), viewer).send(draft()).expect(403)).code).toBe('BULLETIN_NOT_ALLOWED');
    await create(productAdmin);
    for (const who of [viewer, productAdmin]) expect(w.problem(await send(`${id}/publish`, { expectedVersion: 1 }, 403, who)).code).toBe('BULLETIN_NOT_ALLOWED');
    await w.as(w.http.get(bulletins), await world.agentWithoutRole()).expect(403);
    await w.http.get(bulletins).expect(401);
    await send(`${id}/publish`, { expectedVersion: 1 }, 200, world.owner);
  });

  // ADR-0173 §2, §9: a Publicador alone does not read the registry of companies, and still chooses who a bulletin is for.
  it('is for some companies, which whoever writes it chooses by their name', async () => {
    const north = ((await w.as(w.http.post('/v1/companies'), world.owner).send({ name: 'Norte' }).expect(201)).body as { id: string }).id;
    await w.as(w.http.post(`/v1/companies/${north}/domains`), world.owner).send({ domain: 'norte.example.com' }).expect(204);
    await w.as(w.http.get('/v1/companies'), publisher).expect(403);
    await w.as(w.http.get(`${bulletins}/companies`), publisher).expect(200, { items: [{ id: north, name: 'Norte' }], nextCursor: null });
    await w.as(w.http.get(`${bulletins}/companies`), (await world.agentWith(w.productA, 'VIEWER')).headers).expect(403);

    const unknown = { audience: { kind: 'SOME', companyIds: [north, UNKNOWN] } };
    expect(w.problem(await w.as(w.http.post(bulletins), publisher).send(draft(unknown)).expect(422))).toMatchObject({ code: 'INVALID_BULLETIN_DATA', field: 'audience' });
    const id = await create(publisher, { audience: { kind: 'SOME', companyIds: [] } });
    expect((await send(`${id}/publish`, { expectedVersion: 1 }, 422)).body).toMatchObject({ code: 'BULLETIN_INCOMPLETE', missing: ['audience'] });
    await w.as(w.http.put(`${bulletins}/${id}/draft`), publisher).send({ expectedVersion: 1, ...draft({ audience: { kind: 'SOME', companyIds: [north] } }) }).expect(200);
    await send(`${id}/publish`, { expectedVersion: 2 });
    expect([(await read(id)).companies, (await board()).open.map((b) => b.companyCount)]).toEqual([[{ id: north, name: 'Norte' }], [1]]);
  });

  // Two people answering at once must not tell the customers the same thing twice.
  it('publishes one of several updates written over the same reading', async () => {
    const id = await create(publisher);
    await send(`${id}/publish`, { expectedVersion: 1 });
    const answers = await Promise.all(Array.from({ length: 5 }, (_, i) => w.as(w.http.post(`${bulletins}/${id}/updates`), publisher).send({ expectedVersion: 2, stage: 'IDENTIFIED', text: `aviso ${i}` })));
    expect(answers.map((res) => res.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect((await read(id)).updates).toHaveLength(2);
  });

  // ADR-0173 §9: nothing that reaches the customers, and cannot be taken back, is published from a script.
  it('refuses to publish with the personal token of an administrator of the organization', async () => {
    const id = await create(publisher);
    expectOk(await w.app.get(ConfigurePersonalAccessTokensSetting).execute({ actor: admin, enabled: true }));
    const actor = { type: 'AGENT' as const, tenantId: TEST_TENANT_ID, agentId: w.root, tenantAdmin: false, memberships: [], teamIds: [] };
    const personal = { Authorization: `Bearer ${expectOk(await w.app.get(CreatePersonalAccessToken).execute({ actor, name: 'script' })).token}` };
    expect(w.problem(await send(`${id}/publish`, { expectedVersion: 1 }, 403, personal)).code).toBe('BULLETIN_NOT_ALLOWED');
    expect((await read(id)).publishedAt).toBeNull();
  });

  it('archives a deleted component that a bulletin names: the bulletin still says its name', async () => {
    const id = await create(publisher);
    await w.as(w.http.delete(`/v1/service-components/${login}`), world.owner).expect(204);
    expect((await loginState())?.components).toEqual([]);
    expect((await read(id)).components).toMatchObject([{ id: login, name: 'Ingreso', archived: true }]);
    expect(w.problem(await send(`${id}/publish`, { expectedVersion: 1 }, 422))).toMatchObject({ code: 'INVALID_BULLETIN_DATA', field: 'components' });
  });
});
