import { monitoringConnectionCreatedSchema, monitoringConnectionListSchema, monitoringConnectionSchema, monitoringKeyRotatedSchema } from '@tasuke/contracts';
import type { MonitoringConnection, MonitoringConnectionList } from '@tasuke/contracts';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { CreatePersonalAccessToken } from '../src/identity/application/create-personal-access-token.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { ConfigurePersonalAccessTokensSetting } from '../src/installation/application/personal-access-tokens-setting.js';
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
  const world = configurationWorld({ scheduler: { enabled: false }, apiPublicUrl: 'https://desk.example.test' });
  const { w } = world;
  const connections = '/v1/monitoring/connections';
  let publisher: Headers;

  beforeEach(async () => {
    await w.connection.collection('monitoring_connections').deleteMany({});
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Publisher' }));
    await w.as(w.http.put(`/v1/agents/${agentId}/bulletin-publisher`), world.owner).expect(204);
    publisher = { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
  });

  const connect = async (body: object = { tool: 'NEW_RELIC', name: 'New Relic' }) => {
    const answer = await w.as(w.http.post(connections), world.owner).send(body).expect(201);
    expect(answer.headers['cache-control']).toBe('no-store');
    return monitoringConnectionCreatedSchema.parse(answer.body);
  };
  const list = async (who = publisher): Promise<MonitoringConnectionList['items']> => monitoringConnectionListSchema.parse((await w.as(w.http.get(connections), who).expect(200)).body).items;
  const read = async (id: string, who = publisher): Promise<MonitoringConnection> => monitoringConnectionSchema.parse((await w.as(w.http.get(`${connections}/${id}`), who).expect(200)).body);

  describe('its connections', () => {
    it('lets the administrator connect a tool, change it, change its key and revoke it, and who publishes sees how it is', async () => {
      const { id } = await connect({ tool: 'GRAFANA', name: ' Grafana ', serviceLabel: 'app' });
      const createdAt = w.clock.now().toISOString();
      const createdBy = { agentId: w.root, displayName: 'Root Admin' };
      expect(await list()).toEqual([{ id, tool: 'GRAFANA', name: 'Grafana', createdBy, createdAt, lastSignalAt: null, revokedAt: null, ignored: 0 }]);
      const first = await read(id);
      expect(first).toEqual({
        ...{ id, tool: 'GRAFANA', name: 'Grafana', createdBy, createdAt, lastSignalAt: null, revokedAt: null },
        ...{ serviceLabel: 'app', keyPrefix: expect.stringMatching(/^[0-9a-f]{16}$/) as string, keyCreatedAt: createdAt, previousKeyValidUntil: null, signalsUrl: 'https://desk.example.test/v1/monitoring/signals' },
      });

      await w.as(w.http.put(`${connections}/${id}`), world.owner).send({ name: 'Grafana de producción', serviceLabel: 'service' }).expect(204);
      const answer = await w.as(w.http.post(`${connections}/${id}/key-rotation`), world.owner).expect(201);
      expect(answer.headers['cache-control']).toBe('no-store');
      const tomorrow = new Date(w.clock.now().getTime() + 24 * 3_600_000).toISOString();
      expect(monitoringKeyRotatedSchema.parse(answer.body).previousKeyValidUntil).toBe(tomorrow);
      const second = await read(id);
      expect(second).toMatchObject({ name: 'Grafana de producción', serviceLabel: 'service', previousKeyValidUntil: tomorrow });
      expect(second.keyPrefix).not.toBe(first.keyPrefix);

      for (let twice = 0; twice < 2; twice++) await w.as(w.http.delete(`${connections}/${id}/previous-key`), world.owner).expect(204);
      expect((await read(id)).previousKeyValidUntil).toBeNull();
      for (let twice = 0; twice < 2; twice++) await w.as(w.http.post(`${connections}/${id}/revocation`), world.owner).expect(204);
      expect(await list()).toMatchObject([{ id, revokedAt: createdAt }]);

      await w.dispatcher.drain();
      const audited = await w.connection.collection('audit_entries').find({ aggregateType: 'MonitoringConnection' }).sort({ occurredAt: 1, _id: 1 }).toArray();
      expect(audited.map((entry) => (entry.eventType as string).replace('bulletins.monitoring-connection-', ''))).toEqual(['created', 'changed', 'key-rotated', 'previous-key-ended', 'revoked']);
    });

    // Golden rule 10: a key is shown once, and only its hash is kept.
    it('shows a key once and keeps neither it nor the name anywhere else', async () => {
      const logs = captureLogs();
      logs.start();
      onTestFinished(() => void vi.restoreAllMocks());
      const { id, key } = await connect({ tool: 'OTHER', name: 'Canary name' });
      const rotated = monitoringKeyRotatedSchema.parse((await w.as(w.http.post(`${connections}/${id}/key-rotation`), world.owner).expect(201)).body).key;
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
      for (const unknown of [UNKNOWN, 'not-an-id']) {
        expect((await problem(w.http.get(`${connections}/${unknown}`), 404)).code).toBe('MONITORING_CONNECTION_NOT_FOUND');
        expect((await problem(w.http.post(`${connections}/${unknown}/revocation`), 404)).code).toBe('MONITORING_CONNECTION_NOT_FOUND');
      }
      await w.as(w.http.post(`${connections}/${id}/revocation`), world.owner).expect(204);
      for (const change of [() => w.http.put(`${connections}/${id}`).send({ name: 'x' }), () => w.http.post(`${connections}/${id}/key-rotation`), () => w.http.delete(`${connections}/${id}/previous-key`)]) {
        expect((await problem(change(), 409)).code).toBe('MONITORING_CONNECTION_REVOKED');
      }
      for (let i = 0; i < 20; i++) await connect({ tool: 'OTHER', name: `tool ${i}` });
      expect((await problem(w.http.post(connections).send({ tool: 'OTHER', name: 'one more' }), 409)).code).toBe('MONITORING_CONNECTION_LIMIT_REACHED');
    });

    it('is read by who publishes and changed by the administrator of the organization only, never with a personal token', async () => {
      const { id } = await connect();
      expectOk(await w.app.get(ConfigurePersonalAccessTokensSetting).execute({ actor: admin, enabled: true }));
      const actor = { type: 'AGENT' as const, tenantId: TEST_TENANT_ID, agentId: w.root, tenantAdmin: false, memberships: [], teamIds: [] };
      const personal = { Authorization: `Bearer ${expectOk(await w.app.get(CreatePersonalAccessToken).execute({ actor, name: 'script' })).token}` };
      const writes = [
        () => w.http.post(connections).send({ tool: 'OTHER', name: 'x' }),
        () => w.http.put(`${connections}/${id}`).send({ name: 'x' }),
        () => w.http.post(`${connections}/${id}/key-rotation`),
        () => w.http.delete(`${connections}/${id}/previous-key`),
        () => w.http.post(`${connections}/${id}/revocation`),
      ];
      const reads = [() => w.http.get(connections), () => w.http.get(`${connections}/${id}`)];
      const refused = async (who: Headers, requests: typeof writes) => {
        for (const request of requests) expect(w.problem(await w.as(request(), who).expect(403)).code).toBe('MONITORING_NOT_ALLOWED');
      };
      await refused(publisher, writes);
      for (const who of [personal, w.agent(w.ada), await world.productAdminOf(w.productA), await world.agentWithoutRole()]) await refused(who, [...writes, ...reads]);
      for (const request of [...writes, ...reads]) await request().expect(401);
      for (const who of [publisher, world.owner]) expect(await list(who)).toMatchObject([{ id, revokedAt: null }]);
    });
  });
});
