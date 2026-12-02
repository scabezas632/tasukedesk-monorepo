import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { MCP_AUTHORIZATION_BROWSER_HEADER, mcpAuthorizationBrowserCookieOf, mcpConsentSchema, ownMcpGrantsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANTIGRAVITY_CLIENT_ID, CHATGPT_CLIENT_ID, CLAUDE_WEB_CLIENT_ID, CURSOR_CLIENT_ID, GEMINI_CLI_CLIENT_ID, MCP_REMOTE_CLIENT_ID } from '../src/mcp/domain/mcp-oauth-clients.js';
import type { InProcessEventDispatcher } from '../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import { EVENT_DISPATCHER } from '../src/shared/infrastructure/messaging/messaging.tokens.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { McpOAuthFlow } from './support/mcp-oauth-flow.js';
import type { McpOAuthTestClient, McpOAuthWorld } from './support/mcp-oauth-flow.js';
import { OidcTestProvider } from './support/oidc-test-provider.js';

const ORIGIN = 'https://acme.desk.example.com';
const ISSUER = 'https://login.acme.example.com';
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();

/** ADR-0132 §2: ChatGPT by CIMD, with its one redirect. */
const CHATGPT: McpOAuthTestClient = { clientId: CHATGPT_CLIENT_ID, redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect' };
/** ADR-0132 §2, §3: Gemini CLI by its pre-registered public client id, with a loopback redirect on any port. */
const GEMINI_CLI: McpOAuthTestClient = { clientId: GEMINI_CLI_CLIENT_ID, redirectUri: 'http://127.0.0.1:51789/oauth/callback' };
/** ADR-0133 §2: the mcp-remote bridge by its pre-registered public client id; it derives its loopback port from the server URL, and its path is `/oauth/callback`. */
const MCP_REMOTE: McpOAuthTestClient = { clientId: MCP_REMOTE_CLIENT_ID, redirectUri: 'http://127.0.0.1:3335/oauth/callback' };
const CURSOR: McpOAuthTestClient = { clientId: CURSOR_CLIENT_ID, redirectUri: 'http://localhost:8787/callback' };
const ANTIGRAVITY: McpOAuthTestClient = { clientId: ANTIGRAVITY_CLIENT_ID, redirectUri: 'https://antigravity.google/oauth-callback' };

const bearer = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` });
const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };

/** ADR-0132 end to end: the new OAuth clients authorize, hold grants, show their name in «IAs conectadas» and are cut when the organization disables them. */
describe('the OAuth clients of ADR-0132 and ADR-0133: ChatGPT, Antigravity, Cursor, Gemini CLI and mcp-remote', () => {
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
    world = await flow.reset(['claude', 'chatgpt', 'cursor', 'gemini', 'mcp-remote']);
  });

  const connection = (): Connection => testApp.get<Connection>(MONGO_CONNECTION);
  /** The app's own dispatcher loop may hold a row this drain cannot claim: wait until every row was handled. */
  const settle = (): Promise<void> => {
    const dispatcher = testApp.get<InProcessEventDispatcher>(EVENT_DISPATCHER);
    return vi.waitFor(
      async () => {
        await dispatcher.drain();
        expect(await connection().collection('outbox').countDocuments({ status: { $ne: 'published' } })).toBe(0);
      },
      { timeout: 10_000, interval: 50 },
    );
  };
  const list = async () => ownMcpGrantsSchema.parse((await http.get('/v1/me/mcp-grants').set(world.adaPanel).expect(200)).body).items;

  it('ChatGPT (CIMD): authorize, consent and token end to end, and the next call to /v1/mcp is served', async () => {
    const tokens = await flow.tokens('mcp:tickets', CHATGPT);

    expect(tokens.scope).toBe('mcp:tickets');
    await http.post('/v1/mcp').set(bearer(tokens.access_token)).send(ping).expect(200);
    expect((await flow.refresh(tokens.refresh_token, CHATGPT)).status).toBe(200);
    expect(await connection().collection('mcp_grants').find({}).toArray()).toMatchObject([{ mcpClient: 'chatgpt', clientId: CHATGPT_CLIENT_ID }]);
  });

  it('Gemini CLI (pre-registered id): authorize, consent and token end to end through a loopback redirect, and the next call to /v1/mcp is served', async () => {
    const tokens = await flow.tokens('mcp:tickets', GEMINI_CLI);

    await http.post('/v1/mcp').set(bearer(tokens.access_token)).send(ping).expect(200);
    expect(await connection().collection('mcp_grants').find({}).toArray()).toMatchObject([{ mcpClient: 'gemini', clientId: GEMINI_CLI_CLIENT_ID }]);
  });

  it('mcp-remote (pre-registered id): authorize, consent and token through a loopback redirect, its grant is its own (not Claude\'s), and the next call to /v1/mcp is served', async () => {
    const claude = await flow.tokens('mcp:tickets');
    const tokens = await flow.tokens('mcp:tickets', MCP_REMOTE);

    await http.post('/v1/mcp').set(bearer(tokens.access_token)).send(ping).expect(200);
    await http.post('/v1/mcp').set(bearer(claude.access_token)).send(ping).expect(200);
    expect((await flow.refresh(tokens.refresh_token, MCP_REMOTE)).status).toBe(200);
    expect(await connection().collection('mcp_grants').find({}).sort({ mcpClient: 1 }).toArray()).toMatchObject([
      { mcpClient: 'claude', clientId: CLAUDE_WEB_CLIENT_ID, revokedAt: null },
      { mcpClient: 'mcp-remote', clientId: MCP_REMOTE_CLIENT_ID },
    ]);
  });

  it.each([
    ['mcp-remote', MCP_REMOTE],
    ['chatgpt', CHATGPT],
    ['gemini', GEMINI_CLI],
  ] as const)('the consent response over HTTP says which client asks (%s), so the panel can name it in the visitor\'s language', async (mcpClient, client) => {
    const started = await http
      .get('/v1/oauth/authorize')
      .query({
        response_type: 'code',
        client_id: client.clientId,
        redirect_uri: client.redirectUri,
        code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
        code_challenge_method: 'S256',
        resource: `${ORIGIN}/v1/mcp`,
        scope: 'mcp:tickets',
        state: 's',
      })
      .expect(302);
    const transaction = new URL(started.headers['location'] ?? '', ORIGIN).searchParams.get('transaction') ?? '';
    const cookie = ([] as string[]).concat(started.headers['set-cookie'] ?? []).find((entry) => entry.startsWith(`${mcpAuthorizationBrowserCookieOf(transaction)}=`)) ?? '';
    const browser = { [MCP_AUTHORIZATION_BROWSER_HEADER]: cookie.split(';')[0]?.split('=')[1] ?? '' };

    const consent = mcpConsentSchema.parse((await http.get(`/v1/oauth/transactions/${transaction}`).set(browser).expect(200)).body);

    expect(consent.client).toBe(mcpClient);
  });

  it('refuses mcp-remote on the callback path of Claude Code and on an HTTPS redirect', async () => {
    for (const redirect_uri of ['http://127.0.0.1:3335/callback', 'https://127.0.0.1:3335/oauth/callback']) {
      const started = await http.get('/v1/oauth/authorize').query({
        response_type: 'code',
        client_id: MCP_REMOTE.clientId,
        redirect_uri,
        code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
        code_challenge_method: 'S256',
        resource: `${ORIGIN}/v1/mcp`,
        scope: 'mcp:tickets',
        state: 's',
      });
      expect(started.headers['location'] ?? '').toContain('/oauth/error');
    }
  });

  it('«IAs conectadas» names each client for what it is, never as Claude', async () => {
    await flow.tokens('mcp:tickets', CHATGPT);
    await flow.tokens('mcp:tickets', GEMINI_CLI);
    await flow.tokens('mcp:tickets', CURSOR);
    await flow.tokens('mcp:tickets', MCP_REMOTE);

    expect((await list()).map(({ client, clientName }) => [client, clientName]).sort()).toEqual([
      ['chatgpt', 'ChatGPT'],
      ['cursor', 'Cursor'],
      ['gemini', 'Gemini CLI'],
      ['mcp-remote', 'mcp-remote'],
    ]);
  });

  it('names an Antigravity grant «Antigravity»: both Google entries are `gemini`, so a new authorization of one replaces the grant of the other', async () => {
    await flow.tokens('mcp:tickets', GEMINI_CLI);
    await flow.tokens('mcp:tickets', ANTIGRAVITY);

    expect((await list()).map(({ client, clientName }) => [client, clientName])).toEqual([['gemini', 'Antigravity']]);
  });

  it('refuses a client the organization did not enable, though its id is on the list', async () => {
    world = await flow.reset(['claude']);
    const started = await http.get('/v1/oauth/authorize').query({
      response_type: 'code',
      client_id: CHATGPT.clientId,
      redirect_uri: CHATGPT.redirectUri,
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256',
      resource: `${ORIGIN}/v1/mcp`,
      scope: 'mcp:tickets',
      state: 's',
    });
    expect(started.headers['location'] ?? '').toContain('/oauth/error');
    expect(await connection().collection('mcp_grants').countDocuments({})).toBe(0);
  });

  it('refuses an authorization without resource, as it does for Claude (ADR-0132 §4)', async () => {
    const started = await http.get('/v1/oauth/authorize').query({
      response_type: 'code',
      client_id: GEMINI_CLI.clientId,
      redirect_uri: GEMINI_CLI.redirectUri,
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      code_challenge_method: 'S256',
      scope: 'mcp:tickets',
      state: 's',
    });
    expect(started.headers['location'] ?? '').toContain('/oauth/error');
  });

  it.each([
    ['ChatGPT (CIMD)', 'chatgpt', CHATGPT],
    ['Cursor (pre-registered id, loopback /callback)', 'cursor', CURSOR],
    ['Gemini CLI (pre-registered id, loopback /oauth/callback)', 'gemini', GEMINI_CLI],
    ['mcp-remote (pre-registered id, loopback /oauth/callback)', 'mcp-remote', MCP_REMOTE],
  ] as const)('disabling %s revokes its grant and cuts the next call to /v1/mcp; the grant of Claude, still enabled, stays', async (_, mcpClient, client) => {
    const disabled = await flow.tokens('mcp:tickets', client);
    const claude = await flow.tokens('mcp:tickets');
    await http.post('/v1/mcp').set(bearer(disabled.access_token)).send(ping).expect(200);

    const others = ['claude', 'chatgpt', 'cursor', 'gemini', 'mcp-remote'].filter((entry) => entry !== mcpClient).map((entry) => ({ client: entry }));
    await http.put('/v1/mcp-clients').set(world.admin).send({ clients: others }).expect(200);
    await settle();

    expect((await http.post('/v1/mcp').set(bearer(disabled.access_token)).send(ping)).status).toBe(401);
    expect((await flow.refresh(disabled.refresh_token, client)).body).toEqual({ error: 'invalid_grant' });
    expect(await connection().collection('mcp_grants').find({}).sort({ mcpClient: 1 }).toArray()).toMatchObject(
      [
        { mcpClient: 'claude', revokedAt: null },
        { mcpClient, revokedReason: 'CLIENT_DISABLED' },
      ].sort((a, b) => a.mcpClient.localeCompare(b.mcpClient)),
    );
    await http.post('/v1/mcp').set(bearer(claude.access_token)).send(ping).expect(200);
    expect((await list()).map(({ client }) => client)).toEqual(['claude']);
  });
});
