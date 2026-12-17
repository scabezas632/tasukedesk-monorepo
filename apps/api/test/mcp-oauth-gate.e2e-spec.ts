import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { SignJWT } from 'jose';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { Logger } from '@nestjs/common';
import { problemDetailsSchema } from '@tasuke/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MCP_OAUTH_GATE_RATE_LIMIT } from '../src/mcp/mcp-oauth-gate.module.js';
import { InMemoryRateLimiter } from '../src/shared/infrastructure/in-memory-rate-limiter.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { TenancyMode } from '../src/shared/infrastructure/tenancy/tenancy.config.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { McpOAuthFlow } from './support/mcp-oauth-flow.js';
import type { McpOAuthWorld } from './support/mcp-oauth-flow.js';
import { OidcTestProvider } from './support/oidc-test-provider.js';

const ORIGIN = 'https://acme.desk.example.com';
const ISSUER = 'https://login.acme.example.com';
const PRM = `${ORIGIN}/.well-known/oauth-protected-resource/v1/mcp`;
const CHALLENGE = `Bearer resource_metadata="${PRM}", scope="mcp:tickets mcp:conversation mcp:internal-notes mcp:escalation-dialogue mcp:ticket-data mcp:attachments mcp:reply mcp:edit mcp:note mcp:escalate mcp:linear"`; // ADR-0103 §8: one fixed list for every organization
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const sealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };

const rpc = (method: string, params: Record<string, unknown> = {}, id: number | null = 1): Record<string, unknown> => ({ jsonrpc: '2.0', method, params, ...(id === null ? {} : { id }) });
const bearer = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` });

/** ADR-0103 §3, §4, §8, §9 end to end: `POST /v1/mcp` behind the OAuth gate, and the Protected Resource Metadata (RFC 9728) Claude discovers it with. */
describe('the OAuth gate of the MCP, POST /v1/mcp, and its Protected Resource Metadata', () => {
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
      secretSealing: sealing,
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

  const expectUniform401 = (res: request.Response): void => {
    expect([res.status, res.headers['www-authenticate'], res.headers['cache-control'], res.body]).toEqual([401, CHALLENGE, 'no-store', { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } }]);
    expect(res.headers['content-type']).toContain('application/json');
  };

  it('publishes the Protected Resource Metadata at the path its resource inserts, built from the configuration', async () => {
    const res = await http.get('/.well-known/oauth-protected-resource/v1/mcp').set('Host', 'evil.example.com').expect(200);
    expect(res.body).toEqual({
      resource: `${ORIGIN}/v1/mcp`,
      authorization_servers: [ORIGIN],
      scopes_supported: ['mcp:tickets', 'mcp:conversation', 'mcp:internal-notes', 'mcp:escalation-dialogue', 'mcp:ticket-data', 'mcp:attachments', 'mcp:reply', 'mcp:edit', 'mcp:note', 'mcp:escalate', 'mcp:linear'],
      bearer_methods_supported: ['header'],
      resource_name: 'Tasuke Desk',
    });
    expect(res.headers['cache-control']).toBe('public, max-age=300');
  });

  it('answers a call without a token with the 401 that starts Claude\'s discovery', async () => {
    expectUniform401(await http.post('/v1/mcp').send(rpc('initialize', { protocolVersion: '2025-06-18' })));
  });

  it('serves the common tool layer as the agent of the token: initialize, tools/list, tools/call and a notification', async () => {
    const { access_token: token } = await flow.tokens();
    const initialized = await http.post('/v1/mcp').set(bearer(token)).send(rpc('initialize', { protocolVersion: '2025-06-18' })).expect(200);
    expect(initialized.body).toMatchObject({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18', serverInfo: { name: 'tasuke-desk' } } });
    expect(initialized.headers['cache-control']).toBe('no-store');
    const listed = await http.post('/v1/mcp').set(bearer(token)).send(rpc('tools/list')).expect(200);
    expect((listed.body as { result: { tools: Array<{ name: string; annotations: unknown }> } }).result.tools).toEqual([
      expect.objectContaining({ name: 'get_ticket', annotations: expect.objectContaining({ readOnlyHint: true, destructiveHint: false }) }),
      expect.objectContaining({ name: 'search_tickets', title: 'Search tickets', annotations: expect.objectContaining({ readOnlyHint: true, destructiveHint: false }) }),
      expect.objectContaining({ name: 'count_tickets', title: 'Count tickets', annotations: expect.objectContaining({ readOnlyHint: true, destructiveHint: false }) }),
      expect.objectContaining({ name: 'list_my_escalations', title: 'List my escalations', annotations: expect.objectContaining({ readOnlyHint: true, destructiveHint: false }) }),
    ]);
    const called = await http.post('/v1/mcp').set(bearer(token)).send(rpc('tools/call', { name: 'get_ticket', arguments: { number: 'IBU-404' } })).expect(200);
    expect(called.body).toMatchObject({ id: 1, result: { isError: true } }); // Ada has no role: a ticket she cannot see is not found
    for (const args of [{}, { product: 'IBU', breached: true }]) {
      const searched = await http.post('/v1/mcp').set(bearer(token)).send(rpc('tools/call', { name: 'search_tickets', arguments: args })).expect(200);
      expect(searched.body).toMatchObject({ id: 1, result: { isError: false, structuredContent: { tickets: [] } } }); // nothing she may see
    }
    for (const view of ['all', 'teams']) {
      const listed = await http.post('/v1/mcp').set(bearer(token)).send(rpc('tools/call', { name: 'list_my_escalations', arguments: { view } })).expect(200);
      expect(listed.body).toMatchObject({ id: 1, result: { isError: false, structuredContent: { escalations: [] } } });
    }
    await http.post('/v1/mcp').set(bearer(token)).send(rpc('notifications/initialized', {}, null)).expect(202);
  });

  it('asks a token without a content scope for the two scopes of get_ticket_conversation with 403 insufficient_scope, and runs the call with one (ADR-0104 §5)', async () => {
    const call = rpc('tools/call', { name: 'get_ticket_conversation', arguments: { number: 'IBU-404' } });
    const { access_token: facts } = await flow.tokens();
    const refused = await http.post('/v1/mcp').set(bearer(facts)).send(call).expect(403);
    expect(refused.headers['www-authenticate']).toBe(`Bearer error="insufficient_scope", scope="mcp:conversation mcp:internal-notes", resource_metadata="${PRM}"`);
    expect(refused.body).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32003, message: 'Insufficient scope' } });

    const { access_token: notes, scope } = await flow.tokens('mcp:internal-notes');
    expect(scope).toBe('mcp:tickets mcp:internal-notes'); // the facts are always part of a grant
    const answered = await http.post('/v1/mcp').set(bearer(notes)).send(call).expect(200);
    expect(answered.body).toMatchObject({ id: 1, result: { isError: true } }); // Ada has no role and nothing is turned on: the fixed text
  });

  it('asks a token without the dialogue scope for it with 403 insufficient_scope, even holding the conversation scopes, and runs the call with it (ADR-0104 §5)', async () => {
    const call = rpc('tools/call', { name: 'get_escalation_dialogue', arguments: { number: 'IBU-404' } });
    const { access_token: conversation } = await flow.tokens('mcp:conversation mcp:internal-notes');
    const refused = await http.post('/v1/mcp').set(bearer(conversation)).send(call).expect(403);
    expect(refused.headers['www-authenticate']).toBe(`Bearer error="insufficient_scope", scope="mcp:escalation-dialogue", resource_metadata="${PRM}"`);

    const { access_token: dialogue, scope } = await flow.tokens('mcp:escalation-dialogue');
    expect(scope).toBe('mcp:tickets mcp:escalation-dialogue');
    const answered = await http.post('/v1/mcp').set(bearer(dialogue)).send(call).expect(200);
    expect(answered.body).toMatchObject({ id: 1, result: { isError: true } }); // nothing is turned on: the fixed text
  });

  it('asks for mcp:ticket-data with 403 insufficient_scope for list_ticket_fields and for a search with a ticket data filter, never for a plain search (ADR-0104 §6)', async () => {
    const fields = rpc('tools/call', { name: 'list_ticket_fields', arguments: { product: 'IBU' } });
    const filtered = rpc('tools/call', { name: 'search_tickets', arguments: { product: 'IBU', tags: ['VIP'] } });
    const plain = rpc('tools/call', { name: 'search_tickets', arguments: { product: 'IBU' } });
    const { access_token: facts } = await flow.tokens('mcp:conversation');
    for (const call of [fields, filtered]) {
      const refused = await http.post('/v1/mcp').set(bearer(facts)).send(call).expect(403);
      expect(refused.headers['www-authenticate']).toBe(`Bearer error="insufficient_scope", scope="mcp:ticket-data", resource_metadata="${PRM}"`);
    }
    await http.post('/v1/mcp').set(bearer(facts)).send(plain).expect(200);

    const { access_token: data, scope } = await flow.tokens('mcp:ticket-data');
    expect(scope).toBe('mcp:tickets mcp:ticket-data');
    expect((await http.post('/v1/mcp').set(bearer(data)).send(fields).expect(200)).body).toMatchObject({ id: 1, result: { isError: true } }); // nothing is turned on: the fixed text
    expect((await http.post('/v1/mcp').set(bearer(data)).send(filtered).expect(200)).body).toMatchObject({ id: 1, result: { isError: false, structuredContent: { tickets: [] } } });
  });

  it('keeps the audiences apart (golden rule 10): a panel token, a bridge token or a customer token is the uniform 401', async () => {
    expectUniform401(await http.post('/v1/mcp').set(world.adaPanel).send(rpc('tools/list')));
    for (const audience of ['tasuke-agent', 'tasuke-contact', 'tasuke-api']) {
      const key = generateKeyPairSync('ed25519').privateKey;
      const forged = await new SignJWT({ tid: 'x' }).setProtectedHeader({ alg: 'EdDSA', typ: 'at+jwt', kid: 'k' }).setIssuer(ORIGIN).setAudience(audience).setSubject(world.adaId).setIssuedAt().setExpirationTime('5m').setJti('j').sign(key);
      expectUniform401(await http.post('/v1/mcp').set(bearer(forged)).send(rpc('tools/list')));
    }
  });

  it('reloads on every call: a revoked grant, a disabled client and a deactivated agent cut the next call although the token has not expired', async () => {
    const data = testApp.get<Connection>(MONGO_CONNECTION);
    const first = await flow.tokens();
    await http.post('/v1/mcp').set(bearer(first.access_token)).send(rpc('ping')).expect(200);
    await http.post('/v1/oauth/revoke').type('form').send({ token: first.refresh_token, client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata' }).expect(200);
    expectUniform401(await http.post('/v1/mcp').set(bearer(first.access_token)).send(rpc('ping')));

    const second = await flow.tokens();
    await http.put('/v1/mcp-clients').set(world.admin).send({ clients: [] }).expect(200);
    expectUniform401(await http.post('/v1/mcp').set(bearer(second.access_token)).send(rpc('ping')));
    await http.put('/v1/mcp-clients').set(world.admin).send({ clients: [{ client: 'claude' }] }).expect(200);

    const third = await flow.tokens();
    await http.post('/v1/mcp').set(bearer(third.access_token)).send(rpc('ping')).expect(200);
    await data.collection('agents').updateOne({ _id: toBinary(world.adaId) }, { $set: { active: false } });
    expectUniform401(await http.post('/v1/mcp').set(bearer(third.access_token)).send(rpc('ping')));
  });

  it('refuses a body over 64 KiB with 413 before anything parses it', async () => {
    const { access_token: token } = await flow.tokens();
    const res = await http.post('/v1/mcp').set(bearer(token)).set('Content-Type', 'application/json').send(JSON.stringify(rpc('ping', { padding: 'x'.repeat(70 * 1024) })));
    expect([res.status, res.body]).toEqual([413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request too large' } }]);
  });

  it('answers GET and DELETE with 405 once authenticated (no stream, no session), and the uniform 401 without a token', async () => {
    const { access_token: token } = await flow.tokens();
    for (const method of ['get', 'delete'] as const) {
      const allowed = await http[method]('/v1/mcp').set(bearer(token));
      expect([allowed.status, allowed.headers['allow']]).toEqual([405, 'POST']);
      expectUniform401(await http[method]('/v1/mcp'));
    }
  });

  it('leaves the Slackbot gate where it was: /v1/mcp/slack stays closed (404) while Slack is not connected', async () => {
    await http.post('/v1/mcp/slack').send(rpc('ping')).expect(404);
  });
});

/** ADR-0103 §8: the per-agent budget of `/v1/mcp`, with the module's own numbers. */
describe('the per-agent limit of POST /v1/mcp, and a fault of its store', () => {
  let testApp: TestApp;
  let http: ReturnType<typeof request>;
  let flow: McpOAuthFlow;
  /** Set by a test: the limiter's store fails, with the token in its message, as a driver error could carry what it was handed. */
  let storeFault: string | undefined;

  beforeAll(async () => {
    const clock = new FakeClock(TTL_SAFE_EPOCH);
    const limiter = new InMemoryRateLimiter(clock, { ...MCP_OAUTH_GATE_RATE_LIMIT, maxKeys: 10 });
    const idp = await OidcTestProvider.start(ISSUER, clock);
    testApp = await createTestApp({
      clock,
      agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      secretSealing: sealing,
      oidcFetch: idp.fetch,
      mcpAuthorization: { publicUrl: ORIGIN },
      mcpOAuthGateRateLimiter: {
        consume: (key) => (storeFault === undefined ? limiter.consume(key) : Promise.reject(new Error(`store unavailable: ${storeFault}`))),
        refund: (key) => limiter.refund(key),
      },
    });
    http = request(testApp.app.getHttpServer());
    flow = new McpOAuthFlow(testApp, http, idp, ORIGIN, ISSUER);
    await flow.reset();
  });
  afterAll(async () => {
    await testApp.close();
  });
  afterEach(() => {
    storeFault = undefined;
    vi.restoreAllMocks();
  });

  it('answers a fault of the gate with the fixed JSON-RPC 500 that names nothing, not cached, and logs its class without the token', async () => {
    const { access_token: token } = await flow.tokens();
    const lines: string[] = [];
    for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(Logger.prototype, level).mockImplementation((message: unknown) => void lines.push(String(message)));
    storeFault = token;
    const res = await http.post('/v1/mcp').set(bearer(token)).send(rpc('tools/call', { name: 'get_ticket', arguments: { number: 'IBU-1' } }));
    expect([res.status, res.headers['cache-control'], res.body]).toEqual([500, 'no-store', { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } }]);
    expect(res.text).not.toMatch(/store|unavailable|get_ticket|IBU/);
    expect(lines).toContain('mcp_oauth_failed errorName=Error');
    expect(lines.filter((line) => line.includes(token) || line.includes('store unavailable'))).toEqual([]);
  });

  it('lets an agent call 60 times in a window and refuses the 61st with 429 and Retry-After', async () => {
    const { access_token: token } = await flow.tokens();
    const statuses: number[] = [];
    for (let call = 0; call < 60; call += 1) statuses.push((await http.post('/v1/mcp').set(bearer(token)).send(rpc('ping'))).status);
    expect(statuses.filter((status) => status !== 200)).toEqual([]);
    const refused = await http.post('/v1/mcp').set(bearer(token)).send(rpc('ping'));
    expect([refused.status, refused.body, Number(refused.headers['retry-after']) > 0]).toEqual([429, { jsonrpc: '2.0', id: null, error: { code: -32029, message: 'Too many requests' } }, true]);
  });
});

/**
 * ADR-0103 §8, §9: a host that can be no organization's (outside the panel base, the base itself, a deeper subdomain) is not the MCP's to answer: `/v1/mcp` there
 * is the plain 404 of any unknown route, never a JSON-RPC error. A free subdomain of the base still answers the 401 (§8: nothing tells whether it is taken).
 */
describe('POST /v1/mcp on a host that is no organization\'s', () => {
  let testApp: TestApp;
  let http: ReturnType<typeof request>;

  beforeAll(async () => {
    testApp = await createTestApp({ agentAuth: { providers: [] }, tenancy: { mode: TenancyMode.HOSTED, panelBaseUrl: 'https://desk.example.com' } });
    http = request(testApp.app.getHttpServer());
  });
  afterAll(async () => {
    await testApp.close();
  });

  /** The answer without what changes from one request to the next. */
  const shapeOf = (res: request.Response) => {
    const problem = { ...problemDetailsSchema.parse(res.body), instance: undefined, traceId: undefined };
    return { status: res.status, contentType: res.headers['content-type'], wwwAuthenticate: res.headers['www-authenticate'], problem };
  };

  it.each([
    ['post', 'evil.example.com'],
    ['get', 'desk.example.com'],
    ['delete', 'a.acme.desk.example.com'],
  ] as const)('answers %s on %s exactly as an unknown route does, token or not', async (method, host) => {
    const unknownRoute = shapeOf(await http[method]('/v1/no-such-route').set('Host', host));
    expect(unknownRoute.status).toBe(404);
    for (const headers of [{}, bearer('not-a-token')]) {
      const res = await http[method]('/v1/mcp').set('Host', host).set(headers).send(method === 'post' ? rpc('ping') : undefined);
      expect(res.body).not.toHaveProperty('jsonrpc');
      expect(shapeOf(res)).toEqual(unknownRoute);
    }
  });
});
