import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { linearAuthorizationSchema, linearConnectionSchema, linearConnectionStateSchema, problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { LinearAccessTokens } from '../src/linear/application/linear-access-tokens.js';
import { LINEAR_ACCESS_TOKENS } from '../src/linear/linear.tokens.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeLinear } from './fakes/fake-linear-server.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

type Headers = Record<string, string>;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const agentAuth = { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } };
const secretSealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const CLIENT = { clientId: 'tasuke-linear-client', clientSecret: 'tasuke-linear-secret' };
const REDIRECT_URI = 'http://localhost:3001/integrations/linear/callback';
const LINEAR_VARIABLES = ['LINEAR_OAUTH_CLIENT_ID', 'LINEAR_OAUTH_CLIENT_SECRET', 'LINEAR_OAUTH_REDIRECT_URI', 'LINEAR_OAUTH_AUTHORIZATION_URL', 'LINEAR_OAUTH_TOKEN_URL', 'LINEAR_OAUTH_REVOKE_URL', 'LINEAR_API_URL'] as const;

/**
 * ADR-0124 §1 through the real app: the organization administrator connects its Linear workspace against a fake of Linear (start, consent, complete), reads
 * the connection, and disconnects it. The test app has no typed option for Linear's configuration, so `LINEAR_*` are set in the process environment for
 * the life of this file only (and put back after).
 */
describe('the Linear connection: /v1/integrations/linear', () => {
  let app: TestApp;
  let http: ReturnType<typeof request>;
  let linear: FakeLinear;
  let admin: Headers;
  let agent: Headers;
  const saved = new Map<string, string | undefined>();

  beforeAll(async () => {
    linear = new FakeLinear(CLIENT);
    const base = await linear.start();
    const env: Record<(typeof LINEAR_VARIABLES)[number], string> = {
      LINEAR_OAUTH_CLIENT_ID: CLIENT.clientId,
      LINEAR_OAUTH_CLIENT_SECRET: CLIENT.clientSecret,
      LINEAR_OAUTH_REDIRECT_URI: REDIRECT_URI,
      LINEAR_OAUTH_AUTHORIZATION_URL: `${base}/oauth/authorize`,
      LINEAR_OAUTH_TOKEN_URL: `${base}/oauth/token`,
      LINEAR_OAUTH_REVOKE_URL: `${base}/oauth/revoke`,
      LINEAR_API_URL: `${base}/graphql`,
    };
    for (const name of LINEAR_VARIABLES) {
      saved.set(name, process.env[name]);
      process.env[name] = env[name];
    }
    app = await createTestApp({ agentAuth, secretSealing });
    http = request(app.app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
    await linear.stop();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const connection = (): Connection => app.get<Connection>(MONGO_CONNECTION);
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const anAgent = async (displayName: string): Promise<string> => expectOk(await app.get(RegisterAgent).execute({ actor: root, displayName })).agentId;
  const containsAnIssuedToken = (value: unknown): boolean => linear.issued.some((issued) => JSON.stringify(value).includes(issued));

  beforeEach(async () => {
    await Promise.all(['agents', 'linear_connections', 'linear_connection_attempts', 'outbox'].map((name) => connection().collection(name).deleteMany({})));
    const adminId = await anAgent('Admin');
    await connection().collection('agents').updateOne({ displayName: 'Admin' }, { $set: { tenantAdmin: true } });
    admin = await tokenOf(adminId);
    agent = await tokenOf(await anAgent('Agent'));
  });

  it('starts, completes, reads and disconnects the connection, never answering or storing a token in plain text', async () => {
    expect(linearConnectionStateSchema.parse((await http.get('/v1/integrations/linear/connection').set(admin).expect(200)).body)).toEqual({ configured: true, connection: null });

    const started = await http.post('/v1/integrations/linear/connection-attempts').set(admin).expect(201);
    expect(started.headers['cache-control']).toBe('no-store');
    const { authorizationUrl } = linearAuthorizationSchema.parse(started.body);
    expect(new URL(authorizationUrl).searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
    const consent = linear.consent(authorizationUrl);

    const completed = await http.post('/v1/integrations/linear/connection').set(admin).send(consent).expect(200);
    expect(completed.headers['cache-control']).toBe('no-store');
    expect(linearConnectionSchema.parse(completed.body)).toMatchObject({ workspace: linear.workspace, status: 'CONNECTED' });
    expect(containsAnIssuedToken(completed.body)).toBe(false);
    const stored = await connection().collection('linear_connections').find().toArray();
    expect(stored).toHaveLength(1);
    expect(containsAnIssuedToken(stored)).toBe(false);
    expect(stored[0]?.['appActorId']).toBe(linear.appActorId);
    const connected = await connection().collection('outbox').find({ type: 'linear.connected' }).toArray();
    expect(connected.map((event) => event['payload'] as unknown)).toEqual([{ connectionId: expect.any(String) as unknown, workspaceId: linear.workspace.id }]);

    const state = await http.get('/v1/integrations/linear/connection').set(admin).expect(200);
    expect(state.headers['cache-control']).toBe('no-store');
    expect(linearConnectionStateSchema.parse(state.body).connection?.workspace.urlKey).toBe('acme');
    // The later sync tasks get the valid access token, server side only.
    const access = expectOk(await app.get<LinearAccessTokens>(LINEAR_ACCESS_TOKENS).accessToken(TEST_TENANT_ID));
    expect(linear.issued).toContain(access.accessToken);

    const removed = await http.delete('/v1/integrations/linear/connection').set(admin).expect(204);
    expect(removed.headers['cache-control']).toBe('no-store');
    expect(await connection().collection('linear_connections').countDocuments()).toBe(0);
    expect(linear.revoked).toHaveLength(2);
    expect((await connection().collection('outbox').find({ type: 'linear.disconnected' }).toArray()).map((event) => event['payload'] as unknown)).toEqual([
      { connectionId: expect.any(String) as unknown, workspaceId: linear.workspace.id, reason: 'BY_ADMIN' },
    ]);
    expect(containsAnIssuedToken(await connection().collection('outbox').find().toArray())).toBe(false);
    await http.delete('/v1/integrations/linear/connection').set(admin).expect(204);
  });

  it('refuses an agent who is not the organization administrator with a Problem', async () => {
    const calls = [() => http.get('/v1/integrations/linear/connection'), () => http.post('/v1/integrations/linear/connection-attempts'), () => http.delete('/v1/integrations/linear/connection')];
    for (const call of calls) {
      const res = await call().set(agent).expect(403);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(problemDetailsSchema.parse(res.body).code).toBe('INSUFFICIENT_ROLE');
    }
  });

  it('refuses a state no attempt of this agent started', async () => {
    const res = await http.post('/v1/integrations/linear/connection').set(admin).send({ state: 'forged', code: 'whatever' }).expect(422);
    expect(problemDetailsSchema.parse(res.body).code).toBe('LINEAR_CONNECTION_FAILED');
    expect(await connection().collection('linear_connections').countDocuments()).toBe(0);
  });

  it('requires authentication', async () => {
    await http.get('/v1/integrations/linear/connection').expect(401);
  });
});
