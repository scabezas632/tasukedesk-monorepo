import {
  accountNoticeListSchema,
  bulletinBoardSchema,
  bulletinCreatedSchema,
  bulletinSchema,
  componentGroupCreatedSchema,
  monitoredServiceListSchema,
  monitoringConnectionCreatedSchema,
  monitoringConnectionListSchema,
  monitoringConnectionSchema,
  monitoringKeyRotatedSchema,
  monitoringSignalPageSchema,
  serviceComponentCreatedSchema,
} from '@tasuke/contracts';
import type { MonitoredService, MonitoringConnection, MonitoringConnectionList, MonitoringSignalPage } from '@tasuke/contracts';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { CreatePersonalAccessToken } from '../src/identity/application/create-personal-access-token.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { API_KEY_HEADER } from '../src/identity/infrastructure/http/api-key.header.js';
import { ConfigurePersonalAccessTokensSetting } from '../src/installation/application/personal-access-tokens-setting.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { BudgetRateLimiter } from './fakes/fake-rate-limiter.js';
import { configurationWorld } from './support/configuration-world.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { admin, UNKNOWN } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * The monitoring of Shirase through the real app (ADR-0173 §6, §9). What another organization sees and changes is `cross-tenant-routes`.
 */
describe('the monitoring through the app: /v1/monitoring', () => {
  const pace = new BudgetRateLimiter(8, 42);
  const world = configurationWorld({ scheduler: { enabled: false }, apiPublicUrl: 'https://desk.example.test', monitoringSignalRateLimiter: pace });
  const { w } = world;
  const connections = '/v1/monitoring/connections';
  let publisher: Headers;

  beforeEach(async () => {
    pace.reset();
    for (const collection of ['monitoring_connections', 'monitoring_signals', 'monitoring_alerts', 'monitored_services', 'service_catalogs', 'bulletins', 'scheduled_tasks']) await w.connection.collection(collection).deleteMany({});
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Publisher' }));
    await w.as(w.http.put(`/v1/agents/${agentId}/bulletin-publisher`), world.owner).expect(204);
    publisher = { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
  });

  const connect = async (body: object = { tool: 'NEW_RELIC', name: 'New Relic' }) => {
    const answer = await w.as(w.http.post(connections), world.owner).send(body).expect(201);
    expect(answer.headers['cache-control']).toBe('no-store');
    const made = monitoringConnectionCreatedSchema.parse(answer.body);
    expect(made.signalsUrl).toBe('https://desk.example.test/v1/monitoring/signals');
    return made;
  };
  /** Changes `key`, and answers the new one. */
  const rotate = async (id: string, key: string): Promise<string> => {
    const answer = await w.as(w.http.post(`${connections}/${id}/key-rotation`), world.owner).send({ keyPrefix: key.slice(4, 20) }).expect(201);
    return monitoringKeyRotatedSchema.parse(answer.body).key;
  };
  const list = async (who = publisher): Promise<MonitoringConnectionList['items']> => monitoringConnectionListSchema.parse((await w.as(w.http.get(connections), who).expect(200)).body).items;
  const read = async (id: string, who = publisher): Promise<MonitoringConnection> => monitoringConnectionSchema.parse((await w.as(w.http.get(`${connections}/${id}`), who).expect(200)).body);
  const signals = '/v1/monitoring/signals';
  const send = (key: string, message: object | string, headers: Headers = {}) =>
    w.as(w.http.post(signals), { 'X-Monitoring-Key': key, 'Content-Type': 'application/json', ...headers }).send(typeof message === 'string' ? message : JSON.stringify(message));
  const said = (signal: string, services: unknown = ['invoices-api']) => ({ externalId: 'issue-1', signal, services });
  const services = '/v1/monitoring/services';
  const add = (names: string[], componentIds: string[], who = publisher) => w.as(w.http.post(services), who).send({ names, componentIds });
  type Component = { id: string; name: string; groupName: string };
  /** iBuilder, with the components a customer notices. */
  const components = async <const Names extends readonly string[]>(...names: Names) => {
    const visibility = { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: w.productA }] };
    const { id: groupId } = componentGroupCreatedSchema.parse((await w.as(w.http.post('/v1/component-groups'), world.owner).send({ name: 'iBuilder', visibility }).expect(201)).body);
    const made: Component[] = [];
    for (const name of names) made.push({ id: serviceComponentCreatedSchema.parse((await w.as(w.http.post('/v1/service-components'), world.owner).send({ name, groupId }).expect(201)).body).id, name, groupName: 'iBuilder' });
    return made as unknown as { [At in keyof Names]: Component };
  };
  /** Does the work the signals left, as the runner of a replica does every two seconds. */
  const work = () => w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER).runDue();
  /** A token of the administrator for scripts: it never reaches the monitoring. */
  const personalToken = async (): Promise<Headers> => {
    expectOk(await w.app.get(ConfigurePersonalAccessTokensSetting).execute({ actor: admin, enabled: true }));
    const actor = { type: 'AGENT' as const, tenantId: TEST_TENANT_ID, agentId: w.root, tenantAdmin: false, memberships: [], teamIds: [] };
    return { Authorization: `Bearer ${expectOk(await w.app.get(CreatePersonalAccessToken).execute({ actor, name: 'script' })).token}` };
  };
  /** Every request answers these people 403, and nobody at all 401. */
  const refuses = async (people: readonly Headers[], requests: ReadonlyArray<() => ReturnType<typeof w.http.get>>) => {
    for (const who of people) for (const request of requests) expect(w.problem(await w.as(request(), who).expect(403)).code).toBe('MONITORING_NOT_ALLOWED');
    for (const request of requests) await request().expect(401);
  };

  describe('its connections', () => {
    it('lets the administrator connect a tool, change it, change its key and revoke it, and who publishes sees how it is', async () => {
      const { id } = await connect({ tool: 'GRAFANA', name: ' Grafana ', serviceLabel: 'app' });
      const createdAt = w.clock.now().toISOString();
      const createdBy = { agentId: w.root, displayName: 'Root Admin' };
      expect(await list()).toEqual([{ id, tool: 'GRAFANA', name: 'Grafana', createdBy, createdAt, lastSignalAt: null, revokedAt: null, ignored: 0 }]);
      const first = await read(id);
      expect(first).toEqual({
        ...{ id, tool: 'GRAFANA', name: 'Grafana', createdBy, createdAt, lastSignalAt: null, revokedAt: null },
        ...{ serviceLabel: 'app', keyPrefix: expect.stringMatching(/^[0-9a-f]{16}$/) as string, keyCreatedAt: createdAt, previousKeyValidUntil: null, signalsUrl: 'https://desk.example.test/v1/monitoring/signals', ignored: 0 },
      });

      await w.as(w.http.put(`${connections}/${id}`), world.owner).send({ name: 'Grafana de producción', serviceLabel: 'service' }).expect(204);
      const change = () => w.as(w.http.post(`${connections}/${id}/key-rotation`), world.owner).send({ keyPrefix: first.keyPrefix });
      const answer = await change().expect(201);
      expect(w.problem(await change().expect(409)).code).toBe('CONCURRENT_MODIFICATION'); // it is not the key it has any more
      expect(answer.headers['cache-control']).toBe('no-store');
      const tomorrow = new Date(w.clock.now().getTime() + 24 * 3_600_000).toISOString();
      expect(monitoringKeyRotatedSchema.parse(answer.body).previousKeyValidUntil).toBe(tomorrow);
      const second = await read(id);
      expect(second).toMatchObject({ name: 'Grafana de producción', serviceLabel: 'service', previousKeyValidUntil: tomorrow });
      expect(second.keyPrefix).not.toBe(first.keyPrefix);

      const cut = (keyPrefix: string) => w.as(w.http.delete(`${connections}/${id}/previous-key?keyPrefix=${keyPrefix}`), world.owner);
      expect(w.problem(await cut(first.keyPrefix).expect(409)).code).toBe('CONCURRENT_MODIFICATION'); // its previous key is another one by now
      expect((await read(id)).previousKeyValidUntil).toBe(tomorrow);
      for (let twice = 0; twice < 2; twice++) await cut(second.keyPrefix).expect(204);
      expect((await read(id)).previousKeyValidUntil).toBeNull();
      for (let twice = 0; twice < 2; twice++) await w.as(w.http.post(`${connections}/${id}/revocation`), world.owner).expect(204);
      expect(await list()).toMatchObject([{ id, revokedAt: createdAt }]);

      await w.dispatcher.drain();
      const audited = await w.connection.collection('audit_entries').find({ aggregateType: 'MonitoringConnection' }).sort({ occurredAt: 1, _id: 1 }).toArray();
      expect(audited.map((entry) => (entry.eventType as string).replace('bulletins.monitoring-connection-', ''))).toEqual(['created', 'changed', 'key-rotated', 'previous-key-ended', 'revoked']);
    });

    it('changes a key once when it is asked twice at the same moment, and leaves none that works when it is revoked before, after or meanwhile', async () => {
      const change = (id: string, key: string) => w.as(w.http.post(`${connections}/${id}/key-rotation`), world.owner).send({ keyPrefix: key.slice(4, 20) });
      const send = (key: string) => w.as(w.http.post('/v1/monitoring/signals'), { 'X-Monitoring-Key': key }).send({ externalId: 'a', signal: 'fired', services: ['s'] });
      const keyOf = (answer: { body: unknown }): string => monitoringKeyRotatedSchema.parse(answer.body).key;
      const twice = await connect();
      const answers = await Promise.all([change(twice.id, twice.key), change(twice.id, twice.key)]);
      const [done, refused] = answers[0].status === 201 ? answers : [answers[1], answers[0]];
      expect([done.status, refused.status, w.problem(refused).code]).toEqual([201, 409, 'CONCURRENT_MODIFICATION']);
      for (const key of [twice.key, keyOf(done)]) await send(key).expect(202);

      const revoke = (id: string) => w.as(w.http.post(`${connections}/${id}/revocation`), world.owner).expect(204);
      const [before, after, meanwhile] = [await connect(), await connect(), await connect()];
      const changedBefore = await change(before.id, before.key).expect(201);
      await revoke(before.id);
      for (const key of [before.key, keyOf(changedBefore)]) await send(key).expect(401);

      await revoke(after.id);
      expect(w.problem(await change(after.id, after.key).expect(409)).code).toBe('MONITORING_CONNECTION_REVOKED');
      await send(after.key).expect(401);

      const [changed] = await Promise.all([change(meanwhile.id, meanwhile.key), revoke(meanwhile.id)]); // either may be the first here
      if (changed.status !== 201) expect(w.problem(changed).code).toBe('MONITORING_CONNECTION_REVOKED');
      for (const key of [meanwhile.key, ...(changed.status === 201 ? [keyOf(changed)] : [])]) await send(key).expect(401);
    });

    // Golden rule 10: a key is shown once, and only its hash is kept.
    it('shows a key once and keeps neither it nor the name anywhere else', async () => {
      const logs = captureLogs();
      logs.start();
      onTestFinished(() => void vi.restoreAllMocks());
      const { id, key } = await connect({ tool: 'OTHER', name: 'Canary name' });
      const rotated = await rotate(id, key);
      await w.dispatcher.drain();
      const secrets = [key, rotated].map((one) => one.slice('tsm_0123456789abcdef_'.length));
      const stored = JSON.stringify(await w.connection.collection('monitoring_connections').find().toArray());
      const elsewhere = JSON.stringify([await list(), await read(id), await w.connection.collection('outbox').find().toArray(), await w.connection.collection('audit_entries').find().toArray(), logs.lines]);
      logs.expectLive();
      expect(secrets.map((secret) => secret.length)).toEqual([43, 43]);
      for (const secret of secrets) expect([stored, elsewhere].some((text) => text.includes(secret))).toBe(false);
      const hashes = [...stored.matchAll(/"secretHash":"([0-9a-f]{64})"/g)].map(([, hash]) => hash ?? '');
      expect(hashes).toHaveLength(2);
      for (const hash of hashes) expect(elsewhere).not.toContain(hash);
      expect(JSON.stringify([await w.connection.collection('outbox').find().toArray(), await w.connection.collection('audit_entries').find().toArray(), logs.lines])).not.toContain('Canary name');
    });

    it('answers each refusal with its code', async () => {
      const { id } = await connect();
      const problem = async (answer: ReturnType<typeof w.http.get>, status: number) => w.problem(await w.as(answer, world.owner).expect(status));
      expect(await problem(w.http.post(connections).send({ tool: 'NEW_RELIC', name: 'x', serviceLabel: 'service' }), 422)).toMatchObject({ code: 'INVALID_MONITORING_CONNECTION_DATA', field: 'serviceLabel' });
      expect(await problem(w.http.post(connections).send({ tool: 'ZABBIX', name: 'x' }), 422)).toMatchObject({ code: 'VALIDATION_FAILED' });
      expect(await problem(w.http.get(`${connections}?ignoredSince=yesterday`), 422)).toMatchObject({ code: 'VALIDATION_FAILED' });
      expect(await problem(w.http.get(`${connections}/${id}/signals?limit=0`), 422)).toMatchObject({ code: 'VALIDATION_FAILED' });
      expect(await problem(w.http.delete(`${connections}/${id}/previous-key`), 422)).toMatchObject({ code: 'VALIDATION_FAILED' });
      expect(await problem(w.http.get(`${connections}/${id}/signals?cursor=mine`), 422)).toMatchObject({ code: 'INVALID_LIST_QUERY', field: 'cursor' });
      for (const unknown of [UNKNOWN, 'not-an-id']) {
        for (const what of ['', '/signals']) expect((await problem(w.http.get(`${connections}/${unknown}${what}`), 404)).code).toBe('MONITORING_CONNECTION_NOT_FOUND');
        expect((await problem(w.http.post(`${connections}/${unknown}/revocation`), 404)).code).toBe('MONITORING_CONNECTION_NOT_FOUND');
      }
      await w.as(w.http.post(`${connections}/${id}/revocation`), world.owner).expect(204);
      for (const change of [() => w.http.put(`${connections}/${id}`).send({ name: 'x' }), () => w.http.post(`${connections}/${id}/key-rotation`).send({ keyPrefix: 'x' }), () => w.http.delete(`${connections}/${id}/previous-key?keyPrefix=x`)]) {
        expect((await problem(change(), 409)).code).toBe('MONITORING_CONNECTION_REVOKED');
      }
      for (let i = 0; i < 20; i++) await connect({ tool: 'OTHER', name: `tool ${i}` });
      expect((await problem(w.http.post(connections).send({ tool: 'OTHER', name: 'one more' }), 409)).code).toBe('MONITORING_CONNECTION_LIMIT_REACHED');
    });

    it('is read by who publishes and changed by the administrator of the organization only, never with a personal token', async () => {
      const { id } = await connect();
      const writes = [
        () => w.http.post(connections).send({ tool: 'OTHER', name: 'x' }),
        () => w.http.put(`${connections}/${id}`).send({ name: 'x' }),
        () => w.http.post(`${connections}/${id}/key-rotation`).send({ keyPrefix: 'x' }),
        () => w.http.delete(`${connections}/${id}/previous-key?keyPrefix=x`),
        () => w.http.post(`${connections}/${id}/revocation`),
      ];
      const reads = [() => w.http.get(connections), () => w.http.get(`${connections}/${id}`), () => w.http.get(`${connections}/${id}/signals`)];
      await refuses([publisher], writes);
      await refuses([await personalToken(), w.agent(w.ada), await world.productAdminOf(w.productA), await world.agentWithoutRole()], [...writes, ...reads]);
      for (const who of [publisher, world.owner]) expect(await list(who)).toMatchObject([{ id, revokedAt: null }]);
    });
  });

  describe('its signals', () => {
    const kept = async (id: string, query = ''): Promise<MonitoringSignalPage> => monitoringSignalPageSchema.parse((await w.as(w.http.get(`${connections}/${id}/signals${query}`), publisher).expect(200)).body);

    it('takes what a tool sends in either format, answers nothing, and shows who publishes what it did with it', async () => {
      const { id, key } = await connect({ tool: 'ALERTMANAGER', name: 'Alertmanager', serviceLabel: 'app' });
      const group = { groupKey: '{}:{alertname="HighErrorRate"}', status: 'firing', alerts: [{ status: 'firing', labels: { app: 'invoices-api' } }, { status: 'resolved', labels: { app: 'payments-api' } }] };
      for (const message of [group, said('CLOSED', []), said('CREATED'), said('fired', []), 'not JSON', '']) {
        w.clock.advance({ minutes: 1 });
        const answer = await send(key, message).expect(202);
        expect([answer.text, answer.headers['content-type']]).toEqual(['', undefined]);
      }
      const { items, nextCursor } = await kept(id);
      expect(items.map(({ kind, word, services, ignored }) => [kind, word, services, ignored])).toEqual([
        [null, null, [], 'UNREADABLE'],
        [null, null, [], 'UNREADABLE'],
        ['FIRED', 'fired', [], 'NO_SERVICE'],
        [null, 'CREATED', ['invoices-api'], 'UNKNOWN_WORD'],
        ['RECOVERED', 'CLOSED', [], null],
        ['FIRED', 'firing', ['invoices-api'], null],
      ]);
      const lastSignalAt = w.clock.now().toISOString();
      expect([items[0]?.receivedAt, nextCursor]).toEqual([lastSignalAt, null]);
      expect(await read(id)).toMatchObject({ lastSignalAt, ignored: 4 });
      expect(await list()).toMatchObject([{ id, lastSignalAt, ignored: 4 }]);
      const today = monitoringConnectionListSchema.parse((await w.as(w.http.get(connections).query({ ignoredSince: lastSignalAt }), publisher).expect(200)).body);
      expect(today.items).toMatchObject([{ id, ignored: 1 }]);

      const first = await kept(id, '?ignored=true&limit=3');
      const second = await kept(id, `?ignored=true&limit=3&cursor=${first.nextCursor ?? ''}`);
      expect([...first.items, ...second.items].map((signal) => signal.ignored)).toEqual(['UNREADABLE', 'UNREADABLE', 'NO_SERVICE', 'UNKNOWN_WORD']);
      expect(second.nextCursor).toBeNull();
    });

    it('takes the current key, and the previous one for a day, and answers every other credential the same 401', async () => {
      const { id, key: previous } = await connect();
      const revoked = await connect();
      const current = await rotate(id, previous);
      for (const key of [previous, current, revoked.key]) await send(key, said('fired')).expect(202);
      await w.as(w.http.post(`${connections}/${revoked.id}/revocation`), world.owner).expect(204);
      w.clock.advance({ minutes: 24 * 60 });

      const unknown = `tsm_${'0'.repeat(16)}_${'a'.repeat(43)}`;
      const refused = [
        () => w.http.post(signals).send(said('fired')),
        () => send('', said('fired')),
        () => send('tsm_mine', 'not JSON'),
        ...[unknown, previous, revoked.key, `${current}, ${current}`, `${current.slice(0, -1)}${current.endsWith('A') ? 'E' : 'A'}`, w.serviceKeyA].map((key) => () => send(key, said('fired'))),
        () => send(current, said('fired'), { Origin: 'https://app.example.test' }),
        ...[{ [API_KEY_HEADER]: current }, { Authorization: `Bearer ${current}` }, world.owner].map((elsewhere) => () => w.as(w.http.post(signals), elsewhere).send(said('fired'))),
      ];
      const answers = new Set<string>();
      for (const request of refused) {
        const answer = await request().expect(401);
        const { status, code, title, detail } = w.problem(answer);
        answers.add(JSON.stringify([answer.headers['www-authenticate'], status, code, title, detail]));
      }
      expect([...answers]).toEqual([expect.stringMatching(/^\["MonitoringKey",401,"AUTHENTICATION_FAILED",/)]);
      await send(current, said('fired')).expect(202);
      expect(await w.count('monitoring_signals')).toBe(4);
    });

    it('refuses a message that is too large, and a connection that sends too many', async () => {
      const [one, other] = [await connect(), await connect()]; // a connection may send eight here
      const sized = (bytes: number) => `"${'x'.repeat(bytes - 2)}"`;
      expect(w.problem(await send(one.key, sized(256 * 1024 + 1)).expect(413)).code).toBe('MONITORING_SIGNAL_TOO_LARGE');
      await send(one.key, sized(256 * 1024)).expect(202);
      expect((await kept(one.id)).items.map((signal) => signal.ignored)).toEqual(['UNREADABLE', 'TOO_LARGE']);
      for (let i = 2; i < 8; i++) await send(one.key, said('fired')).expect(202);
      const refused = await send(one.key, said('fired')).expect(429);
      expect([w.problem(refused).code, refused.headers['retry-after']]).toEqual(['RATE_LIMITED', '42']);
      await send(other.key, said('fired')).expect(202);
      expect(await w.count('monitoring_signals')).toBe(9);
    });

    // What arrives is somebody else's text: it stays in the signals, and the message itself nowhere.
    it('leaves nothing of a signal in a log, an event, the audit or its connection, and keeps only what it reads of it', async () => {
      const logs = captureLogs();
      logs.start();
      onTestFinished(() => void vi.restoreAllMocks());
      const { id, key } = await connect();
      for (const message of [{ ...said('fired', ['canary-service']), externalId: 'canary-alert', title: 'Canary title' }, said('canary-word'), 'Canary text']) await send(key, message).expect(202);
      await send(`${key}x`, 'Canary text').expect(401);
      await work();
      await w.dispatcher.drain();
      const elsewhere = JSON.stringify([...(await Promise.all(['outbox', 'audit_entries', 'monitoring_connections', 'scheduled_tasks'].map((name) => w.connection.collection(name).find().toArray()))), logs.lines]);
      logs.expectLive();
      expect(elsewhere).not.toMatch(/canary/i);
      expect(elsewhere).not.toContain(key);
      const stored = JSON.stringify(await w.connection.collection('monitoring_signals').find().toArray());
      expect(['canary-service', 'canary-alert', 'canary-word', 'Canary title', 'Canary text'].map((text) => stored.includes(text))).toEqual([true, true, true, false, false]);
      expect(JSON.stringify(await kept(id))).not.toContain('canary-alert');
    });
  });

  describe('its services', () => {
    const table = async (who = publisher): Promise<MonitoredService[]> => monitoredServiceListSchema.parse((await w.as(w.http.get(services), who).expect(200)).body).items;
    const assign = (id: string, componentIds: string[], who = publisher) => w.as(w.http.put(`${services}/${id}/components`), who).send({ componentIds });
    const idOf = async (name: string): Promise<string> => (await table()).find((service) => service.name === name)!.id;

    it('brings the services an alert names, waits for who publishes to say what each one affects, and shows its last alert', async () => {
      const { id, key } = await connect();
      const [login, invoices] = await components('Ingreso', 'Facturas');
      const firstAlertAt = w.clock.now().toISOString();
      const by = { id, name: 'New Relic', tool: 'NEW_RELIC' };
      await send(key, said('fired', ['ibuilder-auth', 'invoices-api'])).expect(202);
      expect(await table()).toEqual([]); // the tool has its answer before the work is done
      w.clock.advance({ minutes: 1 });
      await work();
      const arrived = await table();
      expect(arrived.map(({ name, components: affects, lastAlertAt, lastAlertBy }) => [name, affects, lastAlertAt, lastAlertBy])).toEqual([['ibuilder-auth', [], firstAlertAt, by], ['invoices-api', [], firstAlertAt, by]]);

      await assign(arrived[0]!.id, [login.id, invoices.id]).expect(204);
      await add(['IBUILDER-AUTH', 'payments-api', ' payments-worker '], [invoices.id]).expect(204);
      w.clock.advance({ minutes: 5 });
      await send(key, said('closed', ['invoices-api', 'only-recovered'])).expect(202); // one that recovers is no alert
      await send(key, said('CREATED', ['of-an-unknown-word'])).expect(202); // nor is what was ignored
      await send(key, said('fired', ['Payments-API'])).expect(202);
      await work();
      expect((await table()).map(({ name, components: affects, lastAlertAt, lastAlertBy }) => [name, affects, lastAlertAt, lastAlertBy])).toEqual([
        ['ibuilder-auth', [login, invoices], firstAlertAt, by],
        ['invoices-api', [], firstAlertAt, by],
        ['payments-api', [invoices], w.clock.now().toISOString(), by],
        ['payments-worker', [invoices], null, null],
      ]);

      await assign(arrived[0]!.id, []).expect(204);
      await w.as(w.http.delete(`${services}/${arrived[1]!.id.toUpperCase()}`), world.owner).expect(204);
      expect(w.problem(await w.as(w.http.delete(`${services}/${arrived[1]!.id}`), publisher).expect(404)).code).toBe('MONITORED_SERVICE_NOT_FOUND');
      expect((await table()).map(({ name, components: affects }) => [name, affects.length])).toEqual([['ibuilder-auth', 0], ['payments-api', 1], ['payments-worker', 1]]);
      await send(key, said('fired')).expect(202);
      await work();
      expect((await table()).find(({ name }) => name === 'invoices-api')).toMatchObject({ components: [] }); // an alert brings it back
    });

    it('forgets a component that was archived or deleted, and the service waits for one again', async () => {
      const [login, invoices] = await components('Ingreso', 'Facturas');
      await add(['ibuilder-auth'], [login.id, invoices.id]).expect(204);
      await w.as(w.http.delete(`/v1/service-components/${login.id}`), world.owner).expect(204);
      expect(await table()).toMatchObject([{ components: [{ id: invoices.id }] }]);
      await assign(await idOf('ibuilder-auth'), [invoices.id]).expect(204);
      await w.as(w.http.delete(`/v1/service-components/${invoices.id}`), world.owner).expect(204);
      expect(await table()).toMatchObject([{ name: 'ibuilder-auth', components: [] }]);
      expect(w.problem(await assign(await idOf('ibuilder-auth'), [login.id]).expect(422))).toMatchObject({ code: 'INVALID_MONITORED_SERVICE_DATA', field: 'componentIds' });
    });

    it('answers each refusal with its code', async () => {
      const [login] = await components('Ingreso');
      await add(['ibuilder-auth'], [login.id]).expect(204);
      const problem = async (answer: ReturnType<typeof w.http.get>, status: number) => w.problem(await answer.expect(status));
      expect(await problem(add(['a', 'b'], [UNKNOWN]), 422)).toMatchObject({ code: 'INVALID_MONITORED_SERVICE_DATA', field: 'componentIds' });
      expect(await problem(assign(await idOf('ibuilder-auth'), [login.id, UNKNOWN]), 422)).toMatchObject({ code: 'INVALID_MONITORED_SERVICE_DATA', field: 'componentIds' });
      for (const [names, ids] of [[[], [login.id]], [['  '], [login.id]], [['a'], []], [['x'.repeat(201)], [login.id]]] as [string[], string[]][]) expect((await problem(add(names, ids), 422)).code).toBe('VALIDATION_FAILED');
      for (const unknown of [UNKNOWN, 'not-an-id']) {
        expect((await problem(assign(unknown, [login.id]), 404)).code).toBe('MONITORED_SERVICE_NOT_FOUND');
        expect((await problem(w.as(w.http.delete(`${services}/${unknown}`), publisher), 404)).code).toBe('MONITORED_SERVICE_NOT_FOUND');
      }
      expect(await table()).toMatchObject([{ name: 'ibuilder-auth', components: [login] }]);
    });

    it('is read and changed by who publishes only, never with a personal token', async () => {
      const [login] = await components('Ingreso');
      for (const who of [publisher, world.owner]) await add(['ibuilder-auth'], [login.id], who).expect(204);
      const [{ id }] = await table(world.owner) as [MonitoredService];
      const requests = [
        () => w.http.get(services),
        () => w.http.post(services).send({ names: ['a'], componentIds: [login.id] }),
        () => w.http.put(`${services}/${id}/components`).send({ componentIds: [] }),
        () => w.http.delete(`${services}/${id}`),
      ];
      await refuses([await personalToken(), w.agent(w.ada), await world.productAdminOf(w.productA), await world.agentWithoutRole()], requests);
      expect(await table()).toMatchObject([{ id, components: [login] }]);
    });

    it('brings a service once, and prepares one draft, when two alerts name it at the same moment and three replicas do their work', async () => {
      const [one, other] = [await connect(), await connect()];
      for (let round = 0; round < 4; round++) {
        await Promise.all([one, other].map(({ key }) => send(key, said('fired', [`service-${round}`, 'shared'])).expect(202)));
        await Promise.all([work(), work(), work()]);
        await work();
      }
      expect((await table()).map(({ name }) => name)).toEqual(['service-0', 'service-1', 'service-2', 'service-3', 'shared']);
      expect([await w.count('monitoring_signals'), await w.count('monitoring_alerts'), await w.count('bulletins')]).toEqual([8, 2, 1]);
      // Whichever replica takes them, the scheduler works them one at a time and in the order of their ids.
      const did = (await w.connection.collection('monitoring_signals').find().sort({ _id: 1 }).toArray()).map(({ outcome }) => (outcome as { did: string }).did);
      expect(did).toEqual(['DRAFTED', 'JOINED', ...Array.from({ length: 6 }, () => 'REPEATED')]);
      const done = (await w.connection.collection('scheduled_tasks').find().toArray()).map(({ type, status }) => [type as string, status as string].join(' '));
      expect(done.toSorted()).toEqual(['bulletins.announce-draft COMPLETED', ...Array.from({ length: 8 }, () => 'bulletins.process-monitoring-signal COMPLETED')]); // told once too
    });

    // Golden rule 7 and ADR-0173 §7: how a service is called inside stays in its table and in the alerts of the incident.
    it('leaves the name of a service in no event, audit entry nor log', async () => {
      const logs = captureLogs();
      logs.start();
      onTestFinished(() => void vi.restoreAllMocks());
      const [login] = await components('Ingreso');
      const { key } = await connect();
      await send(key, said('fired', ['canary-arrived'])).expect(202);
      await work();
      await add(['canary-added'], [login.id]).expect(204);
      await assign(await idOf('canary-arrived'), [login.id]).expect(204);
      await w.as(w.http.delete(`${services}/${await idOf('canary-added')}`), publisher).expect(204);
      await w.dispatcher.drain();
      const audited = await w.connection.collection('audit_entries').find({ aggregateType: 'MonitoredService' }).sort({ occurredAt: 1, _id: 1 }).toArray();
      expect(audited.map((entry) => (entry.eventType as string).replace('bulletins.monitored-service-', '')).toSorted()).toEqual(['added', 'assigned', 'removed']); // an alert decides nothing
      logs.expectLive();
      const tasks = await w.connection.collection('scheduled_tasks').find().toArray();
      expect(JSON.stringify([audited, await w.connection.collection('outbox').find().toArray(), tasks, logs.lines])).not.toContain('canary');
    });
  });

  // ADR-0173 §6: «La herramienta detecta, Tasuke prepara y una persona publica.»
  describe('its alerts', () => {
    const drafts = async (who = publisher) => bulletinBoardSchema.parse((await w.as(w.http.get('/v1/bulletins'), who).expect(200)).body).drafts;
    const read = async (id: string, who = publisher) => bulletinSchema.parse((await w.as(w.http.get(`/v1/bulletins/${id}`), who).expect(200)).body);
    const publish = (id: string, expectedVersion: number) => w.as(w.http.post(`/v1/bulletins/${id}/publish`), publisher).send({ expectedVersion });
    /** What a person writes of an incident. */
    const written = (componentId: string) => ({ kind: 'INCIDENT', title: 'No se puede ingresar', components: [{ componentId, impact: 'DOWN' }], audience: { kind: 'ALL' }, startedAt: null, stage: 'INVESTIGATING', text: 'Estamos revisando.' });
    const save = (id: string, expectedVersion: number, draft: object) => w.as(w.http.put(`/v1/bulletins/${id}/draft`), publisher).send({ expectedVersion, ...draft });
    /** A person finishes what the monitoring prepared, and tells the customers. */
    const finish = async (id: string, version: number, componentId: string) => {
      await save(id, version, written(componentId)).expect(200);
      await publish(id, version + 1).expect(200);
    };
    const told = async (who: Headers) => accountNoticeListSchema.parse((await w.as(w.http.get('/v1/me/account-notices'), who).expect(200)).body).items.map(({ kind, incident }) => ({ kind, incident }));

    it('prepares one draft of what fails, which a person finishes and publishes', async () => {
      const [login, invoices] = await components('Ingreso', 'Facturas');
      await add(['ibuilder-auth'], [login.id]).expect(204);
      await add(['invoices-api'], [login.id, invoices.id]).expect(204);
      const { key } = await connect();
      const startedAt = w.clock.now().toISOString();
      await send(key, said('fired', ['ibuilder-auth'])).expect(202);
      w.clock.advance({ minutes: 4 });
      for (const message of [said('fired', ['ibuilder-auth']), { ...said('fired', ['invoices-api']), externalId: 'issue-2' }, said('closed', [])]) await send(key, message).expect(202);
      await work();
      const [draft, ...others] = await drafts();
      expect(others).toEqual([]);
      const { id, version } = draft!;
      expect(await read(id)).toMatchObject({
        ...{ kind: 'INCIDENT', title: 'Problemas en Ingreso y Facturas', components: [{ name: 'Ingreso', impact: null }, { name: 'Facturas', impact: null }], createdBy: null, startedAt, publishedAt: null },
        draftText: 'Algunas personas pueden tener problemas con Ingreso y Facturas. Estamos revisando y avisaremos aquí.',
      });

      expect((await publish(id, version).expect(422)).body).toMatchObject({ code: 'BULLETIN_INCOMPLETE', missing: ['impact'] });
      await finish(id, version, login.id);

      for (const message of [said('fired', ['ibuilder-auth']), said('closed', []), { ...said('closed', []), externalId: 'issue-2' }]) await send(key, message).expect(202);
      await work();
      expect([await drafts(), await read(id)]).toMatchObject([[], { version: version + 2, title: 'No se puede ingresar', components: [{ name: 'Ingreso', impact: 'DOWN' }], closedAt: null }]);
    });

    it('lets nobody save over what another alert added to the draft since they read it', async () => {
      const [login, app] = await components('Ingreso', 'App Onsite');
      await add(['ibuilder-auth'], [login.id]).expect(204);
      await add(['onsite-gateway'], [login.id, app.id]).expect(204);
      const { key } = await connect();
      await send(key, said('fired', ['ibuilder-auth'])).expect(202);
      await work();
      const { id, version } = (await drafts())[0]!;
      await send(key, { ...said('fired', ['onsite-gateway']), externalId: 'issue-2' }).expect(202);
      await work();
      expect(w.problem(await save(id, version, written(login.id)).expect(409)).code).toBe('CONCURRENT_MODIFICATION');
      expect(await read(id)).toMatchObject({ version: version + 1, title: 'Problemas en Ingreso y App Onsite', components: [{ name: 'Ingreso', impact: null }, { name: 'App Onsite', impact: null }] });
      await save(id, version + 1, written(login.id)).expect(200);
    });

    it('keeps the draft of a person that an alert joined an incident, and says when the alert recovers', async () => {
      const [login] = await components('Ingreso');
      await add(['ibuilder-auth'], [login.id]).expect(204);
      const { key } = await connect();
      const { id, version } = bulletinCreatedSchema.parse((await w.as(w.http.post('/v1/bulletins'), publisher).send(written(login.id)).expect(201)).body);
      await send(key, said('fired', ['ibuilder-auth'])).expect(202);
      await work();
      const maintenance = { kind: 'MAINTENANCE', title: 'Mantención', components: [{ componentId: login.id }], audience: { kind: 'ALL' }, schedule: { startsAt: null, endsAt: null, visibleFrom: null }, text: '' };
      expect(w.problem(await save(id, version, maintenance).expect(422))).toMatchObject({ code: 'INVALID_BULLETIN_DATA', field: 'kind' });
      await send(key, said('closed', [])).expect(202);
      await work();
      expect(await read(id)).toMatchObject({ kind: 'INCIDENT', version, alerts: { total: 1, active: 0 } });
    });

    it('tells everybody who publishes, once, what fails and since when', async () => {
      const [login, app] = await components('Ingreso', 'App Onsite');
      await add(['ibuilder-auth'], [login.id, app.id]).expect(204);
      const { key } = await connect();
      const since = w.clock.now().toISOString();
      for (let times = 0; times < 2; times += 1) {
        await send(key, said('fired', ['ibuilder-auth'])).expect(202);
        await work();
        w.clock.advance({ minutes: 4 });
      }
      const incident = { bulletinId: (await drafts())[0]!.id, components: { names: ['Ingreso', 'App Onsite'], more: 0 }, groups: { names: ['iBuilder'], more: 0 }, since };
      for (const who of [publisher, world.owner]) expect(await told(who)).toEqual([{ kind: 'INCIDENT_DRAFTED', incident }]);
      expect(await told(w.agent(w.ada))).toEqual([]);
    });

    // §9: the team reads what the monitoring said; a customer, only what a person wrote.
    it('shows the alerts of a draft to any role in Desk, what each signal did to who publishes, and none of it to a customer', async () => {
      const [login] = await components('Ingreso');
      await add(['canary-auth'], [login.id]).expect(204);
      const { id: connectionId, key } = await connect({ tool: 'NEW_RELIC', name: 'Canary relic' });
      const outcomes = async () => monitoringSignalPageSchema.parse((await w.as(w.http.get(`${connections}/${connectionId}/signals`), publisher).expect(200)).body).items.map(({ outcome }) => outcome);
      const at = w.clock.now().toISOString();
      await send(key, { ...said('fired', ['canary-auth', 'canary-sync']), externalId: 'canary-issue' }).expect(202);
      expect(await outcomes()).toEqual([null]); // its work is not done yet
      await work();

      const viewer = (await world.agentWith(w.productA, 'VIEWER')).headers;
      const [draft] = await drafts(viewer);
      const { id, version, alerts } = await read(draft!.id, viewer);
      const known = { sources: ['Canary relic'], total: 1, active: 1, firstFiredAt: at, recoveredAt: null, discardsAt: null };
      const [named, some] = [{ names: ['canary-auth', 'canary-sync'], more: 0 }, expect.any(String) as string];
      expect(draft?.alerts).toEqual({ ...known, services: named });
      expect(alerts).toEqual({
        ...known,
        services: [{ id: some, name: 'canary-auth', componentIds: [login.id], since: at }, { id: some, name: 'canary-sync', componentIds: [], since: at }],
        suggestions: [],
        latest: [{ id: some, source: 'Canary relic', identifier: 'canary-issue', services: named, firstFiredAt: at, lastFiredAt: at, times: 1, recoveredAt: null }],
      });
      expect(await outcomes()).toEqual([{ did: 'DRAFTED', bulletin: { id, title: 'Problemas en Ingreso', components: 1 }, left: null }]);

      await finish(id, version, login.id);
      const shown = JSON.stringify((await w.as(w.http.get('/v1/me/bulletins'), await w.customer()).expect(200)).body);
      expect([shown.includes('No se puede ingresar'), /canary/i.test(shown)]).toEqual([true, false]);
    });

    it('suggests what another alert brings to a published incident, until who publishes says that it is not part of it, and to watch it once all recovered', async () => {
      const [login, app] = await components('Ingreso', 'App Onsite');
      await add(['ibuilder-auth'], [login.id]).expect(204);
      await add(['onsite-gateway'], [login.id, app.id]).expect(204);
      const { id: connectionId, key } = await connect();
      const second = (signal: string, services: string[]) => ({ ...said(signal, services), externalId: 'issue-2' });
      await send(key, said('fired', ['ibuilder-auth'])).expect(202);
      await work();
      const { id, version } = (await drafts())[0]!;
      await finish(id, version, login.id);
      const since = w.clock.now().toISOString();
      await send(key, second('fired', ['onsite-gateway'])).expect(202);
      await work();
      const suggested = async () => (await read(id, w.agent(w.ada))).alerts?.suggestions;
      expect(await suggested()).toEqual([{ componentId: app.id, services: { names: ['onsite-gateway'], more: 0 }, since }]);

      const ignore = (who: Headers, componentId = app.id) => w.as(w.http.put(`/v1/bulletins/${id}/ignored-components/${componentId}`), who);
      expect(w.problem(await ignore(w.agent(w.ada)).expect(403)).code).toBe('BULLETIN_NOT_ALLOWED');
      for (const nothing of [connectionId, 'not-an-id']) expect(w.problem(await ignore(publisher, nothing).expect(404)).code).toBe('SERVICE_COMPONENT_NOT_FOUND');
      await ignore(publisher).expect(204);
      expect([await suggested(), (await read(id)).version]).toEqual([[], version + 2]);

      for (const message of [said('closed', []), second('closed', [])]) await send(key, message).expect(202);
      await work();
      const { items } = monitoringSignalPageSchema.parse((await w.as(w.http.get(`${connections}/${connectionId}/signals`), publisher).expect(200)).body);
      expect(items.slice(0, 2).map(({ outcome }) => [outcome?.did, outcome?.left])).toEqual([['SUGGESTED_MONITORING', 0], ['RECOVERED', 1]]);
      expect(await read(id)).toMatchObject({ stage: 'INVESTIGATING', version: version + 2 });
    });

    it('is of the one that stays once a person joins its draft to another, or who publishes to an incident that the customers see', async () => {
      const [login, app, invoices] = await components('Ingreso', 'App Onsite', 'Facturas');
      const { key } = await connect();
      const names = ['ibuilder-auth', 'onsite-gateway', 'invoices-api'] as const;
      for (const [i, component] of [login, app, invoices].entries()) {
        await add([names[i]!], [component.id]).expect(204);
        await send(key, { ...said('fired', [names[i]]), externalId: names[i] }).expect(202);
        await work();
      }
      const [third, second, first] = await drafts();
      const join = (id: string, gone: { id: string; version: number }, who = publisher) => w.as(w.http.post(`/v1/bulletins/${id}/joined-drafts`), who).send({ drafts: [{ id: gone.id, expectedVersion: gone.version }] });

      await join(first!.id, second!, w.agent(w.ada)).expect(204);
      expect(await read(first!.id)).toMatchObject({ version: 2, untouched: true, title: 'Problemas en Ingreso y App Onsite', components: [{ name: 'Ingreso' }, { name: 'App Onsite' }], alerts: { total: 2, active: 2 } });
      expect(await read(second!.id)).toMatchObject({ discarded: { at: w.clock.now().toISOString(), by: { agentId: w.ada }, into: first!.id }, alerts: null });
      const board = bulletinBoardSchema.parse((await w.as(w.http.get('/v1/bulletins'), publisher).expect(200)).body);
      expect([board.drafts.map(({ id }) => id), board.discardedCount]).toEqual([[third!.id, first!.id], 0]);
      expect(w.problem(await join(first!.id, second!).expect(409)).code).toBe('CONCURRENT_MODIFICATION');
      expect(w.problem(await join(first!.id, { ...second!, version: 2 }).expect(409)).code).toBe('BULLETIN_DISCARDED');
      expect(w.problem(await join(third!.id, third!).expect(422))).toMatchObject({ code: 'INVALID_BULLETIN_DATA', field: 'drafts' });
      const ofPerson = bulletinCreatedSchema.parse((await w.as(w.http.post('/v1/bulletins'), publisher).send(written(login.id)).expect(201)).body);
      expect(w.problem(await join(third!.id, ofPerson).expect(422))).toMatchObject({ code: 'INVALID_BULLETIN_DATA', field: 'drafts' });
      await w.as(w.http.post(`/v1/bulletins/${ofPerson.id}/discard`), publisher).send({ expectedVersion: ofPerson.version }).expect(204);

      await finish(first!.id, 2, login.id);
      expect(w.problem(await join(first!.id, third!, w.agent(w.ada)).expect(403)).code).toBe('BULLETIN_NOT_ALLOWED');
      await join(first!.id, third!).expect(204);
      for (const name of names) await send(key, { ...said('closed', []), externalId: name }).expect(202);
      await work();
      expect(await read(first!.id)).toMatchObject({ version: 4, title: 'No se puede ingresar', components: [{ name: 'Ingreso' }], alerts: { total: 3, active: 0 } });
      expect(await drafts()).toEqual([]);
    });

    it('discards by itself the draft of one that recovered a day ago, and keeps it in the history', async () => {
      const { key } = await connect();
      for (const message of [said('fired', ['legacy-sync']), said('closed', [])]) await send(key, message).expect(202);
      await work();
      expect(await w.count('bulletins', { state: 'DRAFT' })).toBe(1);
      w.clock.advance({ minutes: 24 * 60 });
      await work();
      expect(await w.count('bulletins', { state: 'DISCARDED', 'discarded.by': null })).toBe(1);
    });
  });
});
