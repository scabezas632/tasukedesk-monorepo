import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { ownMcpGrantsSchema, problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { McpOAuthFlow } from './support/mcp-oauth-flow.js';
import type { McpOAuthWorld } from './support/mcp-oauth-flow.js';
import { OidcTestProvider } from './support/oidc-test-provider.js';

const ORIGIN = 'https://acme.desk.example.com';
const ISSUER = 'https://login.acme.example.com';
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();

/** ADR-0103 §3, §7 end to end: «IAs conectadas», the agent's own OAuth grants, listed and revoked through `/v1/me/mcp-grants`. */
describe('the agent\'s connected AIs: GET /v1/me/mcp-grants and DELETE /v1/me/mcp-grants/{grantId}', () => {
  let testApp: TestApp;
  let http: ReturnType<typeof request>;
  let flow: McpOAuthFlow;
  let world: McpOAuthWorld;
  let clock: FakeClock;

  beforeAll(async () => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    const idp = await OidcTestProvider.start(ISSUER, clock);
    testApp = await createTestApp({
      clock,
      agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
      oidcFetch: idp.fetch,
      mcpAuthorization: { publicUrl: ORIGIN },
    });
    http = request(testApp.app.getHttpServer());
    flow = new McpOAuthFlow(testApp, http, idp, ORIGIN, ISSUER);
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(async () => {
    clock.advance({ seconds: 3_600 });
    world = await flow.reset();
  });

  const list = async (headers: Record<string, string>) => {
    const res = await http.get('/v1/me/mcp-grants').set(headers).expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    return ownMcpGrantsSchema.parse(res.body).items;
  };

  it('lists the agent\'s own grant: the client, its name, when it was connected and when it was last renewed; nothing else', async () => {
    expect(await list(world.adaPanel)).toEqual([]);
    const connectedAt = clock.now().toISOString();
    const tokens = await flow.tokens();
    clock.advance({ minutes: 5 });
    await flow.refresh(tokens.refresh_token).then((res) => expect(res.status).toBe(200));
    const items = await list(world.adaPanel);
    expect(items).toEqual([{ id: expect.any(String), client: 'claude', clientName: 'Claude', connectedAt, lastActiveAt: clock.now().toISOString() }]);
    expect(JSON.stringify(items)).not.toContain('subject-of-ada');
    expect(await list(world.admin)).toEqual([]); // another agent sees none of Ada's
  });

  it('revokes at once: the refresh family dies, the next call to /v1/mcp is refused, and the list is empty', async () => {
    const tokens = await flow.tokens();
    const [grant] = await list(world.adaPanel);
    await http.post('/v1/mcp').set('Authorization', `Bearer ${tokens.access_token}`).send({ jsonrpc: '2.0', id: 1, method: 'ping' }).expect(200);
    await http.delete(`/v1/me/mcp-grants/${grant?.id.toUpperCase() ?? ''}`).set(world.adaPanel).expect(204);
    expect((await flow.refresh(tokens.refresh_token)).body).toEqual({ error: 'invalid_grant' });
    expect((await http.post('/v1/mcp').set('Authorization', `Bearer ${tokens.access_token}`).send({ jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401);
    expect(await list(world.adaPanel)).toEqual([]);
    const stored = await testApp.get<Connection>(MONGO_CONNECTION).collection('mcp_grants').findOne({});
    expect(stored?.['revokedReason']).toBe('REVOKED_BY_AGENT');
  });

  it('answers another agent\'s grant, an unknown one, an already revoked one and a value that is not an id as 404, and revokes nothing', async () => {
    await flow.tokens();
    const [grant] = await list(world.adaPanel);
    const id = grant?.id ?? '';
    for (const [headers, path] of [
      [world.admin, id],
      [world.adaPanel, '00000000-0000-7000-8000-00000000dead'],
      [world.adaPanel, 'not-an-id'],
    ] as const) {
      const res = await http.delete(`/v1/me/mcp-grants/${path}`).set(headers);
      expect([res.status, problemDetailsSchema.parse(res.body).code]).toEqual([404, 'MCP_GRANT_NOT_FOUND']);
    }
    expect(await list(world.adaPanel)).toHaveLength(1);
    await http.delete(`/v1/me/mcp-grants/${id}`).set(world.adaPanel).expect(204);
    expect((await http.delete(`/v1/me/mcp-grants/${id}`).set(world.adaPanel)).status).toBe(404);
  });

  it('answers an expired grant that was never revoked as 404, as the list no longer shows it, and leaves it unrevoked', async () => {
    await flow.tokens();
    const [grant] = await list(world.adaPanel);
    const grants = testApp.get<Connection>(MONGO_CONNECTION).collection('mcp_grants');
    await grants.updateOne({}, { $set: { idleExpiresAt: new Date(clock.now().getTime() - 1_000) } });
    expect(await list(world.adaPanel)).toEqual([]);
    const res = await http.delete(`/v1/me/mcp-grants/${grant?.id ?? ''}`).set(world.adaPanel);
    expect([res.status, problemDetailsSchema.parse(res.body).code]).toEqual([404, 'MCP_GRANT_NOT_FOUND']);
    expect((await grants.findOne({}))?.['revokedAt']).toBeNull();
  });

  it('is the panel\'s only: an MCP access token and no token are 401 (golden rule 10)', async () => {
    const { access_token: mcpToken } = await flow.tokens();
    for (const headers of [{ Authorization: `Bearer ${mcpToken}` }, {}]) {
      const res = await http.get('/v1/me/mcp-grants').set(headers);
      expect([res.status, problemDetailsSchema.parse(res.body).code]).toEqual([401, 'AUTHENTICATION_FAILED']);
    }
  });
});
