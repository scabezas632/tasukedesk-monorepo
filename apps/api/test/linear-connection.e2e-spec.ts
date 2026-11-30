import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { linearAuthorizationSchema, linearConnectionSchema, linearConnectionStateSchema, problemDetailsSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import type { LinearAccessTokens } from '../src/linear/application/linear-access-tokens.js';
import type { LinearConfig } from '../src/linear/infrastructure/linear.config.js';
import { LINEAR_ACCESS_TOKENS } from '../src/linear/linear.tokens.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeLinear } from './fakes/fake-linear-server.js';
import { createTestApp } from './support/app.js';
import type { TestApp, TestAppOptions } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

type Headers = Record<string, string>;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const agentAuth = { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } };
const secretSealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const CLIENT = { clientId: 'tasuke-linear-client', clientSecret: 'tasuke-linear-secret' };
const REDIRECT_URI = 'http://localhost:3001/integrations/linear/callback';
const ATTEMPTS = '/v1/integrations/linear/connection-attempts';
const CONNECTION = '/v1/integrations/linear/connection';

/** The installation's Linear app, pointed at the fake of Linear listening on `base`. */
const linearOf = (base: string): Partial<LinearConfig> => ({
  oauth: { ...CLIENT, redirectUri: REDIRECT_URI },
  endpoints: { authorizationUrl: `${base}/oauth/authorize`, tokenUrl: `${base}/oauth/token`, revokeUrl: `${base}/oauth/revoke`, graphqlUrl: `${base}/graphql` },
});

/** A test app with two administrators and an agent, recreated before each test. */
function harness(options: () => TestAppOptions) {
  const world = {} as { app: TestApp; http: ReturnType<typeof request>; admin: Headers; otherAdmin: Headers; agent: Headers };
  const connection = (): Connection => world.app.get<Connection>(MONGO_CONNECTION);
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await world.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const anAgent = async (displayName: string, tenantAdmin = false): Promise<string> => {
    const { agentId } = expectOk(await world.app.get(RegisterAgent).execute({ actor: root, displayName }));
    if (tenantAdmin) await connection().collection('agents').updateOne({ displayName }, { $set: { tenantAdmin: true } });
    return agentId;
  };

  beforeAll(async () => {
    world.app = await createTestApp(options());
    world.http = request(world.app.app.getHttpServer());
  });
  afterAll(async () => {
    await world.app.close();
  });
  beforeEach(async () => {
    await Promise.all(['agents', 'linear_connections', 'linear_connection_attempts', 'outbox'].map((name) => connection().collection(name).deleteMany({})));
    world.admin = await tokenOf(await anAgent('Admin', true));
    world.otherAdmin = await tokenOf(await anAgent('Other admin', true));
    world.agent = await tokenOf(await anAgent('Agent'));
  });

  return { world, connection };
}

/** Asserts a Problem (RFC 9457) with its code, never a token of Linear's in it. */
function expectProblem(res: request.Response, status: number, code: string): void {
  expect(res.status).toBe(status);
  expect(res.headers['content-type']).toContain('application/problem+json');
  expect(problemDetailsSchema.parse(res.body).code).toBe(code);
}

/**
 * ADR-0124 §1 through the real app: the organization administrator connects its Linear workspace against a fake of Linear (start, consent, complete), reads
 * the connection, and disconnects it. The configuration comes in through the test app's typed `linear` option, never the process environment.
 */
describe('the Linear connection: /v1/integrations/linear', () => {
  const linear = new FakeLinear(CLIENT);
  let base = '';
  beforeAll(async () => {
    base = await linear.start();
  });
  afterAll(async () => {
    await linear.stop();
  });
  const { world, connection } = harness(() => ({ agentAuth, secretSealing, linear: linearOf(base) }));
  const containsAnIssuedToken = (value: unknown): boolean => linear.issued.some((issued) => JSON.stringify(value).includes(issued));
  const startAs = async (headers: Headers): Promise<{ readonly code: string; readonly state: string }> => linear.consent(linearAuthorizationSchema.parse((await world.http.post(ATTEMPTS).set(headers).expect(201)).body).authorizationUrl);

  beforeEach(() => {
    linear.tokenOutage = undefined;
    linear.graphqlOverride = undefined;
  });

  it('starts, completes, reads and disconnects the connection, never answering or storing a token in plain text', async () => {
    const { http, admin } = world;
    expect(linearConnectionStateSchema.parse((await http.get(CONNECTION).set(admin).expect(200)).body)).toEqual({ configured: true, connection: null });

    const started = await http.post(ATTEMPTS).set(admin).expect(201);
    expect(started.headers['cache-control']).toBe('no-store');
    const { authorizationUrl } = linearAuthorizationSchema.parse(started.body);
    expect(new URL(authorizationUrl).searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
    const consent = linear.consent(authorizationUrl);

    const completed = await http.post(CONNECTION).set(admin).send(consent).expect(200);
    expect(completed.headers['cache-control']).toBe('no-store');
    expect(linearConnectionSchema.parse(completed.body)).toMatchObject({ workspace: linear.workspace, status: 'CONNECTED' });
    expect(containsAnIssuedToken(completed.body)).toBe(false);
    const stored = await connection().collection('linear_connections').find().toArray();
    expect(stored).toHaveLength(1);
    expect(containsAnIssuedToken(stored)).toBe(false);
    expect(stored[0]?.['appActorId']).toBe(linear.appActorId);
    const connected = await connection().collection('outbox').find({ type: 'linear.connected' }).toArray();
    expect(connected.map((event) => event['payload'] as unknown)).toEqual([{ connectionId: expect.any(String) as unknown, workspaceId: linear.workspace.id }]);

    const state = await http.get(CONNECTION).set(admin).expect(200);
    expect(state.headers['cache-control']).toBe('no-store');
    expect(linearConnectionStateSchema.parse(state.body).connection?.workspace.urlKey).toBe('acme');
    // The later sync tasks get the valid access token, server side only.
    const access = expectOk(await world.app.get<LinearAccessTokens>(LINEAR_ACCESS_TOKENS).accessToken(TEST_TENANT_ID));
    expect(linear.issued).toContain(access.accessToken);

    const revokedBefore = linear.revoked.length;
    const removed = await http.delete(CONNECTION).set(admin).expect(204);
    expect(removed.headers['cache-control']).toBe('no-store');
    expect(await connection().collection('linear_connections').countDocuments()).toBe(0);
    expect(linear.revoked.length - revokedBefore).toBe(2);
    expect((await connection().collection('outbox').find({ type: 'linear.disconnected' }).toArray()).map((event) => event['payload'] as unknown)).toEqual([
      { connectionId: expect.any(String) as unknown, workspaceId: linear.workspace.id, reason: 'BY_ADMIN' },
    ]);
    expect(containsAnIssuedToken(await connection().collection('outbox').find().toArray())).toBe(false);
    await http.delete(CONNECTION).set(admin).expect(204);
  });

  it('refuses an agent who is not the organization administrator on every route with a Problem, completing included', async () => {
    const { http, agent, admin } = world;
    const consent = await startAs(admin);
    const calls = [() => http.get(CONNECTION), () => http.post(ATTEMPTS), () => http.post(CONNECTION).send(consent), () => http.delete(CONNECTION)];
    for (const call of calls) expectProblem(await call().set(agent), 403, 'INSUFFICIENT_ROLE');
    expect(await connection().collection('linear_connections').countDocuments()).toBe(0);
    // The refused completion burned nothing: the administrator still finishes with the same state.
    await http.post(CONNECTION).set(admin).send(consent).expect(200);
  });

  it.each([
    ['an empty body', {}],
    ['a body without the code', { state: 'a-state' }],
    ['a body with an extra property', { state: 'a-state', code: 'a-code', tenantId: 'x' }],
    ['a state over 512 characters', { state: 's'.repeat(513), code: 'a-code' }],
    ['an empty code', { state: 'a-state', code: '' }],
  ])('refuses %s with a validation Problem', async (_, body) => {
    const res = await world.http.post(CONNECTION).set(world.admin).send(body);
    expect(res.status).toBe(422);
    expect(res.headers['content-type']).toContain('application/problem+json');
    const problem = validationProblemDetailsSchema.parse(res.body);
    expect(problem.code).toBe('VALIDATION_FAILED');
    expect(problem.errors.length).toBeGreaterThan(0);
    expect(JSON.stringify(problem)).not.toContain('s'.repeat(513));
  });

  it('refuses a state no attempt of this agent started', async () => {
    expectProblem(await world.http.post(CONNECTION).set(world.admin).send({ state: 'forged', code: 'whatever' }), 422, 'LINEAR_CONNECTION_FAILED');
    expect(await connection().collection('linear_connections').countDocuments()).toBe(0);
  });

  it('refuses the state another administrator started, which stays for them', async () => {
    const { http, admin, otherAdmin } = world;
    const consent = await startAs(admin);

    expectProblem(await http.post(CONNECTION).set(otherAdmin).send(consent), 422, 'LINEAR_CONNECTION_FAILED');
    expect(await connection().collection('linear_connections').countDocuments()).toBe(0);
    await http.post(CONNECTION).set(admin).send(consent).expect(200);
  });

  it('refuses an attempt that expired', async () => {
    const consent = await startAs(world.admin);
    await connection().collection('linear_connection_attempts').updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });

    expectProblem(await world.http.post(CONNECTION).set(world.admin).send(consent), 422, 'LINEAR_CONNECTION_FAILED');
    expect(await connection().collection('linear_connections').countDocuments()).toBe(0);
  });

  it('refuses a code Linear refuses', async () => {
    const { state } = await startAs(world.admin);

    expectProblem(await world.http.post(CONNECTION).set(world.admin).send({ state, code: 'a-code-linear-never-issued' }), 422, 'LINEAR_CONNECTION_FAILED');
    expect(await connection().collection('linear_connections').countDocuments()).toBe(0);
  });

  it.each([
    ['cannot be reached', { status: 503 }],
    ['rate-limits', { status: 429, headers: { 'retry-after': '30' } }],
  ])('answers 503 LINEAR_UNAVAILABLE when Linear %s, keeping nothing', async (_, outage) => {
    const consent = await startAs(world.admin);
    linear.tokenOutage = outage;

    expectProblem(await world.http.post(CONNECTION).set(world.admin).send(consent), 503, 'LINEAR_UNAVAILABLE');
    expect(await connection().collection('linear_connections').countDocuments()).toBe(0);
  });

  it('answers 502 for a workspace answer the integration does not expect, revoking the fresh grant', async () => {
    const consent = await startAs(world.admin);
    linear.graphqlOverride = { data: { viewer: { id: linear.appActorId } } };
    const revokedBefore = linear.revoked.length;

    expectProblem(await world.http.post(CONNECTION).set(world.admin).send(consent), 502, 'LINEAR_UNEXPECTED_RESPONSE');
    expect(await connection().collection('linear_connections').countDocuments()).toBe(0);
    expect(linear.revoked.length - revokedBefore).toBe(2);
  });

  it('requires authentication', async () => {
    await world.http.get(CONNECTION).expect(401);
  });
});

describe('the Linear connection of an installation without a Linear OAuth app', () => {
  const { world } = harness(() => ({ agentAuth, secretSealing }));

  it('says it cannot connect, and refuses to start with 409 LINEAR_NOT_CONFIGURED', async () => {
    expect(linearConnectionStateSchema.parse((await world.http.get(CONNECTION).set(world.admin).expect(200)).body)).toEqual({ configured: false, connection: null });
    expectProblem(await world.http.post(ATTEMPTS).set(world.admin), 409, 'LINEAR_NOT_CONFIGURED');
  });
});

describe('the Linear connection of an installation without a master key', () => {
  const { world, connection } = harness(() => ({ agentAuth, linear: linearOf('http://127.0.0.1:9') }));

  it('refuses to start with 409 SECRET_SEALING_NOT_CONFIGURED, keeping no attempt', async () => {
    expectProblem(await world.http.post(ATTEMPTS).set(world.admin), 409, 'SECRET_SEALING_NOT_CONFIGURED');
    expect(await connection().collection('linear_connection_attempts').countDocuments()).toBe(0);
  });
});
