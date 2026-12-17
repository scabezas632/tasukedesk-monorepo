import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { agentSessionSchema, identityProviderCreatedSchema, MCP_AUTHORIZATION_BROWSER_HEADER, mcpAuthorizationBrowserCookieOf, mcpConsentDecisionSchema, mcpConsentSchema, mcpSignInBoundSchema, oidcAuthorizationSchema, problemDetailsSchema } from '@tasuke/contracts';
import { decodeJwt, decodeProtectedHeader } from 'jose';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { CLAUDE_CODE_CLIENT_ID, CLAUDE_WEB_CLIENT_ID } from '../src/mcp/domain/mcp-oauth-clients.js';
import { OAUTH_ADDRESS_RATE_LIMIT, OAUTH_METADATA_RATE_LIMIT } from '../src/mcp/mcp-authorization.module.js';
import { InMemoryRateLimiter } from '../src/shared/infrastructure/in-memory-rate-limiter.js';
import type { InProcessEventDispatcher } from '../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import { EVENT_DISPATCHER } from '../src/shared/infrastructure/messaging/messaging.tokens.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { clearDirectory } from './support/directory.js';
import { OidcTestProvider } from './support/oidc-test-provider.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const ORIGIN = 'https://acme.desk.example.com';
const ISSUER = 'https://login.acme.example.com';
const CALLBACK = `${ORIGIN}/auth/callback`;
const SECRET = 'CANARY-CLIENT-SECRET';
const VERIFIER = randomBytes(32).toString('base64url');
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();

const authorizeQuery = (overrides: Record<string, string> = {}): Record<string, string> => ({
  response_type: 'code',
  client_id: CLAUDE_WEB_CLIENT_ID,
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
  code_challenge: CHALLENGE,
  code_challenge_method: 'S256',
  resource: `${ORIGIN}/v1/mcp`,
  scope: 'mcp:tickets',
  state: 'claude-state',
  ...overrides,
});

/**
 * ADR-0103 §2-§5, §8, §9 end to end through the real app: Claude sends the browser to `/v1/oauth/authorize`, the panel signs the agent in at the organization's
 * provider with the purpose MCP_AUTHORIZATION (no panel session), the agent approves with the CSRF token, and the browser returns to Claude with a code.
 */
describe('MCP authorization server: metadata, /v1/oauth/authorize and the consent API', () => {
  let testApp: TestApp;
  let http: ReturnType<typeof request>;
  let clock: FakeClock;
  let idp: OidcTestProvider;
  let admin: Record<string, string>;
  let adaId: string;
  let providerId: string;

  beforeAll(async () => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    idp = await OidcTestProvider.start(ISSUER, clock);
    testApp = await createTestApp({
      clock,
      agentAuth: { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } },
      secretSealing: { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } },
      oidcFetch: idp.fetch,
      mcpAuthorization: { publicUrl: ORIGIN },
    });
    http = request(testApp.app.getHttpServer());
  });
  afterAll(async () => {
    await testApp.close();
  });

  const connection = (): Connection => testApp.get<Connection>(MONGO_CONNECTION);
  beforeEach(async () => {
    clock.advance({ seconds: 3_600 });
    await Promise.all(['agents', 'agent_identity_providers', 'platform_admin_guard', 'outbox', 'integration_settings', 'mcp_authorization_codes', 'mcp_grants'].map((name) => connection().collection(name).deleteMany({})));
    await clearDirectory(testApp);
    await Promise.all(['agent_sessions', 'agent_sign_in_attempts', 'mcp_authorization_transactions'].map((name) => testApp.get<Connection>(DIRECTORY_CONNECTION).collection(name).deleteMany({})));
    const { agentId } = expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Tenant Admin' }));
    await connection().collection('agents').updateOne({ displayName: 'Tenant Admin' }, { $set: { tenantAdmin: true } });
    admin = { Authorization: `Bearer ${(await testApp.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
    adaId = expectOk(await testApp.get(RegisterAgent).execute({ actor: root, displayName: 'Ada' })).agentId;
    idp.register({ clientId: 'tasuke-acme', method: 'client_secret_basic', secret: SECRET });
    const body = { kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme staff', issuer: ISSUER, clientId: 'tasuke-acme', clientAuthMethod: 'client_secret_basic', clientSecret: SECRET, redirectUris: [CALLBACK] };
    providerId = identityProviderCreatedSchema.parse((await http.post('/v1/identity-providers').set(admin).send(body).expect(201)).body).id;
    expectOk(await testApp.get(LinkAgentIdentity).execute({ actor: root, agentId: adaId, provider: 'acme-entra', subject: 'subject-of-ada' }));
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'claude' }] }).expect(200);
  });

  const transactionOf = (location: string | undefined): string => new URL(location ?? '', ORIGIN).searchParams.get('transaction') ?? '';
  /** The value of the browser binding cookie `/v1/oauth/authorize` set, which the panel BFF forwards in its header. */
  const cookieOf = (res: request.Response): string => {
    const name = mcpAuthorizationBrowserCookieOf(transactionOf(res.headers['location']));
    return ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((entry) => entry.startsWith(`${name}=`)) ?? '';
  };
  const bindingOf = (res: request.Response): string => cookieOf(res).split(';')[0]?.split('=')[1] ?? '';
  const authorize = (query = authorizeQuery()) => http.get('/v1/oauth/authorize').query(query);
  /** An authorization started by one browser: its transaction reference and the browser binding its cookie carries. */
  const started = async (query = authorizeQuery()): Promise<{ transaction: string; browser: Record<string, string> }> => {
    const res = await authorize(query).expect(302);
    return { transaction: transactionOf(res.headers['location']), browser: { [MCP_AUTHORIZATION_BROWSER_HEADER]: bindingOf(res) } };
  };
  const genericErrorOf = (res: request.Response): void => {
    expect(res.status).toBe(302);
    const location = new URL(res.headers['location'] ?? '', ORIGIN);
    expect([location.origin, location.pathname, [...location.searchParams.keys()]]).toEqual([ORIGIN, '/oauth/error', ['reference']]);
    expect(res.headers['location']?.startsWith('/oauth/error?reference=')).toBe(true); // relative: the Host header is never copied
  };
  /** The panel's part: start the sign-in for the transaction, sign in at the provider, bind the return. Answers the CSRF token. */
  const signIn = async (transaction: string, browser: Record<string, string>): Promise<string> => {
    const begun = oidcAuthorizationSchema.parse((await http.post(`/v1/oauth/transactions/${transaction}/sign-in`).set(browser).send({ provider: 'acme-entra', redirectUri: CALLBACK }).expect(201)).body);
    const { code, state } = idp.authorize(begun.authorizationUrl, { subject: 'subject-of-ada' });
    return mcpSignInBoundSchema.parse((await http.post(`/v1/oauth/transactions/${transaction}/identity`).set(browser).send({ state, code }).expect(200)).body).csrfToken;
  };
  const refusedAs = (res: request.Response): void => {
    expect([res.status, problemDetailsSchema.parse(res.body).code]).toEqual([400, 'MCP_AUTHORIZATION_FAILED']);
  };

  it('publishes the RFC 8414 metadata at the root, built from the configuration', async () => {
    const res = await http.get('/.well-known/oauth-authorization-server').set('Host', 'evil.example.com').expect(200);
    expect(res.body).toEqual({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/v1/oauth/authorize`,
      token_endpoint: `${ORIGIN}/v1/oauth/token`,
      revocation_endpoint: `${ORIGIN}/v1/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['mcp:tickets', 'mcp:conversation', 'mcp:internal-notes', 'mcp:escalation-dialogue', 'mcp:ticket-data', 'mcp:attachments', 'mcp:reply', 'mcp:edit', 'mcp:note', 'mcp:escalate', 'mcp:linear'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
  });

  it('runs the whole authorization: authorize, sign-in with the purpose (no panel session), consent, back to Claude with code, state and iss', async () => {
    const res = await authorize().expect(302);
    expect(res.headers['location']?.startsWith('/oauth/consent?transaction=')).toBe(true);
    const transaction = transactionOf(res.headers['location']);
    const browser = { [MCP_AUTHORIZATION_BROWSER_HEADER]: bindingOf(res) };
    expect(mcpConsentSchema.parse((await http.get(`/v1/oauth/transactions/${transaction}`).set(browser).expect(200)).body)).toMatchObject({ status: 'AWAITING_SIGN_IN', clientName: 'Claude', redirectHost: 'claude.ai', agentName: null, scopes: ['mcp:tickets'] });

    const csrfToken = await signIn(transaction, browser);
    expect(await testApp.get<Connection>(DIRECTORY_CONNECTION).collection('agent_sessions').countDocuments({})).toBe(0);
    expect(mcpConsentSchema.parse((await http.get(`/v1/oauth/transactions/${transaction}`).set(browser).expect(200)).body)).toMatchObject({ status: 'AWAITING_CONSENT', agentName: 'Ada' });

    const { redirectTo } = mcpConsentDecisionSchema.parse((await http.post(`/v1/oauth/transactions/${transaction}/approval`).set(browser).send({ csrfToken }).expect(200)).body);
    const back = new URL(redirectTo);
    expect([`${back.origin}${back.pathname}`, back.searchParams.get('state'), back.searchParams.get('iss')]).toEqual(['https://claude.ai/api/mcp/auth_callback', 'claude-state', ORIGIN]);
    const code = back.searchParams.get('code') ?? '';
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stored = await connection().collection('mcp_authorization_codes').findOne({});
    expect(stored?.['_id']).toBe(createHash('sha256').update(code).digest('hex')); // only the digest
    expect(JSON.stringify(stored)).not.toContain(code);
  });

  it('accepts Claude Code with a loopback redirect on any port', async () => {
    await authorize(authorizeQuery({ client_id: CLAUDE_CODE_CLIENT_ID, redirect_uri: 'http://localhost:61234/callback' })).expect(302);
  });

  it.each([
    ['an unknown client', { client_id: 'https://evil.example.com/meta' }],
    ['a redirect that is not exact', { redirect_uri: 'https://claude.ai/api/mcp/auth_callback/x' }],
    ['PKCE plain', { code_challenge_method: 'plain' }],
    ['the resource of another organization', { resource: 'https://other.desk.example.com/v1/mcp' }],
    ['a scope that does not exist', { scope: 'mcp:files' }],
    ['no state', { state: '' }],
  ])('sends %s to the one generic error of the panel', async (_, overrides) => {
    genericErrorOf(await authorize(authorizeQuery(overrides)));
  });

  it('sends a client the organization did not enable to the same generic error', async () => {
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [] }).expect(200);
    genericErrorOf(await authorize());
  });

  it('answers every refusal of the consent API with the one Problem MCP_AUTHORIZATION_FAILED', async () => {
    const { transaction, browser } = await started();
    const forged = await http.post(`/v1/oauth/transactions/${transaction}/approval`).set(browser).send({ csrfToken: 'forged' }).expect(400);
    expect(problemDetailsSchema.parse(forged.body).code).toBe('MCP_AUTHORIZATION_FAILED');
    const unknown = await http.get(`/v1/oauth/transactions/${randomBytes(32).toString('base64url')}`).set(browser).expect(400);
    expect([unknown.headers['content-type'], problemDetailsSchema.parse(unknown.body).code]).toEqual([expect.stringContaining('application/problem+json'), 'MCP_AUTHORIZATION_FAILED']);
  });

  it('never opens a panel session with a sign-in started for an authorization', async () => {
    const { transaction, browser } = await started();
    const begun = oidcAuthorizationSchema.parse((await http.post(`/v1/oauth/transactions/${transaction}/sign-in`).set(browser).send({ provider: 'acme-entra', redirectUri: CALLBACK }).expect(201)).body);
    const { code, state } = idp.authorize(begun.authorizationUrl, { subject: 'subject-of-ada' });
    const res = await http.post('/v1/auth/oidc/sessions').send({ state, code });
    expect([res.status, problemDetailsSchema.parse(res.body).code]).toEqual([401, 'AUTHENTICATION_FAILED']);
    expect(agentSessionSchema.safeParse(res.body).success).toBe(false);
  });

  it('denies: back to Claude with error=access_denied', async () => {
    const { transaction, browser } = await started();
    const csrfToken = await signIn(transaction, browser);
    const back = new URL(mcpConsentDecisionSchema.parse((await http.post(`/v1/oauth/transactions/${transaction}/denial`).set(browser).send({ csrfToken }).expect(200)).body).redirectTo);
    expect([back.searchParams.get('error'), back.searchParams.get('code')]).toEqual(['access_denied', null]);
  });

  it('sets the browser binding as a __Host- cookie, Secure, HttpOnly, SameSite=Lax, for as long as the transaction lives', async () => {
    const res = await authorize().expect(302);
    const cookie = cookieOf(res);
    expect(cookie.startsWith('__Host-tasuke-mcp-authorization-')).toBe(true);
    expect(bindingOf(res)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie.split('; ').slice(1).sort()).toEqual(['HttpOnly', 'Max-Age=600', 'Path=/', 'SameSite=Lax', 'Secure'].sort());
    const stored = await testApp.get<Connection>(DIRECTORY_CONNECTION).collection('mcp_authorization_transactions').findOne({});
    expect(JSON.stringify(stored)).not.toContain(bindingOf(res)); // only its digest
  });

  it('lets two authorizations started in one browser both complete: each keeps its own binding cookie (two Claude windows, or Claude and Claude Code)', async () => {
    const jar = new Map<string, string>(); // the browser: a cookie set again under the same name replaces the earlier one
    const keep = (res: request.Response): void => {
      for (const entry of ([] as string[]).concat(res.headers['set-cookie'] ?? [])) {
        const pair = entry.split(';')[0] ?? '';
        jar.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
      }
    };
    const first = await authorize().expect(302);
    keep(first);
    const second = await authorize(authorizeQuery({ state: 'second-state' })).expect(302);
    keep(second);
    for (const res of [first, second]) {
      const transaction = transactionOf(res.headers['location']);
      const browser = { [MCP_AUTHORIZATION_BROWSER_HEADER]: jar.get(mcpAuthorizationBrowserCookieOf(transaction)) ?? '' }; // what the panel BFF forwards for this transaction
      const csrfToken = await signIn(transaction, browser);
      await http.post(`/v1/oauth/transactions/${transaction}/approval`).set(browser).send({ csrfToken }).expect(200);
    }
  });

  it('binds the transaction to the browser that started it: another one, with the reference but not the binding, can neither read, sign in, bind nor decide', async () => {
    const { transaction, browser } = await started();
    const stranger = { [MCP_AUTHORIZATION_BROWSER_HEADER]: bindingOf(await authorize().expect(302)) }; // a binding of ANOTHER transaction
    for (const others of [{}, stranger]) {
      refusedAs(await http.get(`/v1/oauth/transactions/${transaction}`).set(others));
      refusedAs(await http.post(`/v1/oauth/transactions/${transaction}/sign-in`).set(others).send({ provider: 'acme-entra', redirectUri: CALLBACK }));
    }
    // The stranger signs in as themselves with a sign-in of their own and tries to bind it to the victim's transaction.
    const begun = oidcAuthorizationSchema.parse((await http.post(`/v1/oauth/transactions/${transaction}/sign-in`).set(browser).send({ provider: 'acme-entra', redirectUri: CALLBACK }).expect(201)).body);
    const { code, state } = idp.authorize(begun.authorizationUrl, { subject: 'subject-of-ada' });
    refusedAs(await http.post(`/v1/oauth/transactions/${transaction}/identity`).set(stranger).send({ state, code }));
    const csrfToken = mcpSignInBoundSchema.parse((await http.post(`/v1/oauth/transactions/${transaction}/identity`).set(browser).send({ state, code }).expect(200)).body).csrfToken;
    refusedAs(await http.post(`/v1/oauth/transactions/${transaction}/approval`).set(stranger).send({ csrfToken }));
    refusedAs(await http.post(`/v1/oauth/transactions/${transaction}/denial`).set(stranger).send({ csrfToken }));
    await http.post(`/v1/oauth/transactions/${transaction}/approval`).set(browser).send({ csrfToken }).expect(200); // the browser that started it still can
  });

  it('cancels before signing in: back to Claude with error=access_denied, state and iss', async () => {
    const { transaction, browser } = await started();
    const back = new URL(mcpConsentDecisionSchema.parse((await http.post(`/v1/oauth/transactions/${transaction}/denial`).set(browser).send({}).expect(200)).body).redirectTo);
    expect([back.searchParams.get('error'), back.searchParams.get('state'), back.searchParams.get('iss')]).toEqual(['access_denied', 'claude-state', ORIGIN]);
    refusedAs(await http.get(`/v1/oauth/transactions/${transaction}`).set(browser)); // taken
  });

  it('sends the client back with error=access_denied when its approval can no longer be honoured (the client was disabled meanwhile)', async () => {
    const { transaction, browser } = await started();
    const csrfToken = await signIn(transaction, browser);
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [] }).expect(200);
    const back = new URL(mcpConsentDecisionSchema.parse((await http.post(`/v1/oauth/transactions/${transaction}/approval`).set(browser).send({ csrfToken }).expect(200)).body).redirectTo);
    expect([back.searchParams.get('error'), back.searchParams.get('code'), back.searchParams.get('state'), back.searchParams.get('iss')]).toEqual(['access_denied', null, 'claude-state', ORIGIN]);
  });
  /** The whole browser part, as a client would see it: authorize, sign in, approve. Answers the code Claude receives. */
  const approvedCode = async (query = authorizeQuery()): Promise<string> => {
    const { transaction, browser } = await started(query);
    const csrfToken = await signIn(transaction, browser);
    const { redirectTo } = mcpConsentDecisionSchema.parse((await http.post(`/v1/oauth/transactions/${transaction}/approval`).set(browser).send({ csrfToken }).expect(200)).body);
    return new URL(redirectTo).searchParams.get('code') ?? '';
  };
  const tokenRequest = (form: Record<string, string>) => http.post('/v1/oauth/token').type('form').send(form);
  const codeForm = (code: string, overrides: Record<string, string> = {}): Record<string, string> => ({
    grant_type: 'authorization_code',
    code,
    code_verifier: VERIFIER,
    redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
    client_id: CLAUDE_WEB_CLIENT_ID,
    resource: `${ORIGIN}/v1/mcp`,
    ...overrides,
  });
  const refreshForm = (refreshToken: string): Record<string, string> => ({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: CLAUDE_WEB_CLIENT_ID });
  const oauthErrorOf = (res: request.Response, status: number, error: string): void => {
    expect([res.status, res.body, res.headers['content-type'], res.headers['cache-control'], res.headers['pragma']]).toEqual([status, { error }, expect.stringContaining('application/json'), 'no-store', 'no-cache']);
  };

  it('trades the code for tokens, rotates the refresh token, detects its reuse and revokes the grant (ADR-0103 §3, §4)', async () => {
    const code = await approvedCode();
    const issued = await tokenRequest(codeForm(code)).expect(200);
    expect([issued.headers['cache-control'], issued.headers['pragma']]).toEqual(['no-store', 'no-cache']);
    expect(issued.body).toEqual({ access_token: expect.any(String), token_type: 'Bearer', expires_in: 900, refresh_token: expect.stringMatching(/^tmr_/), scope: 'mcp:tickets' });
    const body = issued.body as { access_token: string; refresh_token: string };
    const claims = decodeJwt(body.access_token);
    expect(decodeProtectedHeader(body.access_token).typ).toBe('at+jwt');
    expect(claims).toMatchObject({ iss: ORIGIN, aud: `${ORIGIN}/v1/mcp`, sub: adaId, tid: TEST_TENANT_ID, client_id: CLAUDE_WEB_CLIENT_ID, scope: 'mcp:tickets' });
    const grants = connection().collection('mcp_grants');
    expect(JSON.stringify(await grants.findOne({}))).not.toContain(body.refresh_token.slice(4));
    expect((await connection().collection('outbox').find({ type: /^mcp\./ }).toArray()).map((row): unknown => row['type'])).toEqual(['mcp.grant-issued']);

    oauthErrorOf(await tokenRequest(codeForm(code)), 400, 'invalid_grant'); // a second use of the code revokes what it issued
    oauthErrorOf(await tokenRequest(refreshForm(body.refresh_token)), 400, 'invalid_grant');
    expect(await grants.findOne({})).toMatchObject({ revokedReason: 'CODE_REUSED' });
  });

  it('rotates on every refresh, answers the same successor inside 30 s, and revokes the grant on a reuse after it', async () => {
    const { refresh_token: first } = (await tokenRequest(codeForm(await approvedCode())).expect(200)).body as { refresh_token: string };
    const rotated = (await tokenRequest(refreshForm(first)).expect(200)).body as { refresh_token: string };
    expect(rotated.refresh_token).not.toBe(first);
    expect(((await tokenRequest(refreshForm(first)).expect(200)).body as { refresh_token: string }).refresh_token).toBe(rotated.refresh_token);
    clock.advance({ seconds: 31 });
    oauthErrorOf(await tokenRequest(refreshForm(first)), 400, 'invalid_grant');
    expect(await connection().collection('mcp_grants').findOne({})).toMatchObject({ revokedReason: 'REUSE_DETECTED' });
    oauthErrorOf(await tokenRequest(refreshForm(rotated.refresh_token)), 400, 'invalid_grant');
  });

  it('revokes the grant of a presented token (RFC 7009) and answers 200 for an unknown one', async () => {
    const issued = (await tokenRequest(codeForm(await approvedCode())).expect(200)).body as { refresh_token: string; access_token: string };
    const unknown = await http.post('/v1/oauth/revoke').type('form').send({ token: 'never-issued', client_id: CLAUDE_WEB_CLIENT_ID }).expect(200);
    expect([unknown.headers['cache-control'], unknown.text]).toEqual(['no-store', '']);
    await http.post('/v1/oauth/revoke').type('form').send({ token: issued.access_token, client_id: CLAUDE_WEB_CLIENT_ID }).expect(200);
    expect(await connection().collection('mcp_grants').findOne({})).toMatchObject({ revokedReason: 'REVOKED_BY_CLIENT' });
    oauthErrorOf(await tokenRequest(refreshForm(issued.refresh_token)), 400, 'invalid_grant');
    oauthErrorOf(await http.post('/v1/oauth/revoke').type('form').send({ client_id: CLAUDE_WEB_CLIENT_ID }), 400, 'invalid_request');
  });

  it('answers RFC 6749 errors, never Problem Details: a JSON body, no-store, 401 for an unknown client', async () => {
    oauthErrorOf(await tokenRequest({ grant_type: 'password', client_id: CLAUDE_WEB_CLIENT_ID }), 400, 'unsupported_grant_type');
    oauthErrorOf(await tokenRequest(codeForm('x', { client_id: 'https://evil.example.com/meta' })), 401, 'invalid_client');
    oauthErrorOf(await http.post('/v1/oauth/token').send({ grant_type: 'refresh_token' }), 400, 'invalid_request'); // JSON, not a form
    oauthErrorOf(await http.post('/v1/oauth/token').type('form').send('grant_type=refresh_token&grant_type=authorization_code'), 400, 'invalid_request'); // repeated
    oauthErrorOf(await tokenRequest(codeForm(await approvedCode(), { code_verifier: randomBytes(32).toString('base64url') })), 400, 'invalid_grant');
  });

  it('keeps the audiences apart (golden rule 10): the panel API refuses an MCP access token', async () => {
    const { access_token: mcpToken } = (await tokenRequest(codeForm(await approvedCode())).expect(200)).body as { access_token: string };
    const res = await http.get('/v1/me').set('Authorization', `Bearer ${mcpToken}`);
    expect([res.status, problemDetailsSchema.parse(res.body).code]).toEqual([401, 'AUTHENTICATION_FAILED']);
  });
  it('revokes the grants of claude when the organization disables it, and those authorized with a provider when it is disabled (ADR-0103 §6, ADR-0046 §12)', async () => {
    const dispatcher = testApp.get<InProcessEventDispatcher>(EVENT_DISPATCHER);
    // The app's own dispatcher loop may hold a row this drain cannot claim: wait until every row was handled.
    const settle = (): Promise<void> =>
      vi.waitFor(async () => {
        await dispatcher.drain();
        expect(await connection().collection('outbox').countDocuments({ status: { $ne: 'published' } })).toBe(0);
      }, { timeout: 10_000, interval: 50 });
    const grants = connection().collection('mcp_grants');
    const { refresh_token: refreshToken } = (await tokenRequest(codeForm(await approvedCode())).expect(200)).body as { refresh_token: string };
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [] }).expect(200);
    await settle();
    expect(await grants.findOne({})).toMatchObject({ revokedReason: 'CLIENT_DISABLED' });
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'claude' }] }).expect(200);
    oauthErrorOf(await tokenRequest(refreshForm(refreshToken)), 400, 'invalid_grant'); // enabling it again revives nothing

    await tokenRequest(codeForm(await approvedCode())).expect(200);
    await http.delete(`/v1/identity-providers/${providerId}/enabled`).set(admin).expect(204);
    await settle();
    expect(await grants.countDocuments({ revokedReason: 'PROVIDER_DISABLED' })).toBe(1);
    expect(await grants.countDocuments({ revokedAt: null })).toBe(0);
  });
});

describe('the boot where MCP access tokens can be signed (a sealing key exists) but the secret of the refresh tokens is missing', () => {
  const sealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };
  it('fails naming only AGENT_SESSION_TOKEN_SECRET: MCP refresh tokens must derive from the same secret on every replica and after a restart', async () => {
    const failure = await createTestApp({ agentAuth: { providers: [] }, agentSession: { tokenSecret: undefined }, secretSealing: sealing, mcpAuthorization: { publicUrl: ORIGIN } }).then(
      (app) => app.close().then(() => undefined),
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('AGENT_SESSION_TOKEN_SECRET');
  });
});

/**
 * ADR-0103 §8, decided 2026-11-08: the per-address budgets of the authorization server, each with the module's own numbers. The metadata have one of their own
 * (600 a minute: in hosted mode claude.ai and Desktop read every organization's from one range of addresses); `/v1/oauth/authorize` keeps 60 a minute.
 */
describe('the per-address limits of the MCP authorization server', () => {
  let testApp: TestApp;
  let http: ReturnType<typeof request>;
  let clock: FakeClock;

  beforeAll(async () => {
    clock = new FakeClock(TTL_SAFE_EPOCH);
    testApp = await createTestApp({
      clock,
      agentAuth: { providers: [] },
      mcpAuthorization: { publicUrl: ORIGIN },
      mcpOAuthAddressRateLimiter: new InMemoryRateLimiter(clock, { ...OAUTH_ADDRESS_RATE_LIMIT, maxKeys: 10 }),
      mcpOAuthMetadataRateLimiter: new InMemoryRateLimiter(clock, { ...OAUTH_METADATA_RATE_LIMIT, maxKeys: 10 }),
    });
    http = request(testApp.app.getHttpServer());
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(() => {
    clock.advance({ seconds: 61 }); // every test starts in a window of its own
  });

  const RFC_8414 = '/.well-known/oauth-authorization-server';
  const PRM = '/.well-known/oauth-protected-resource/v1/mcp';
  const readAll = async (paths: readonly string[]): Promise<number[]> => {
    const statuses: number[] = [];
    for (const path of paths) statuses.push((await http.get(path)).status);
    return statuses;
  };
  const expectRateLimited = (res: request.Response): void => {
    expect([res.status, problemDetailsSchema.parse(res.body).code, Number(res.headers['retry-after']) > 0]).toEqual([429, 'RATE_LIMITED', true]);
  };

  it('lets one address read the metadata 600 times in a window and refuses the 601st with 429 and Retry-After', async () => {
    const statuses: number[] = [];
    for (let read = 0; read < 600; read += 1) statuses.push((await http.get('/.well-known/oauth-authorization-server')).status);
    expect(statuses.filter((status) => status !== 200)).toEqual([]);
    const refused = await http.get('/.well-known/oauth-authorization-server');
    expect([refused.status, problemDetailsSchema.parse(refused.body).code, Number(refused.headers['retry-after']) > 0]).toEqual([429, 'RATE_LIMITED', true]);
  });

  it('lets one address read the Protected Resource Metadata 600 times in a window and refuses the 601st with 429 and Retry-After', async () => {
    expect((await readAll(Array.from({ length: 600 }, () => PRM))).filter((status) => status !== 200)).toEqual([]);
    expectRateLimited(await http.get(PRM));
  });

  it('counts both documents in ONE budget: reads of either spend it, and once it is spent both answer 429', async () => {
    const alternated = Array.from({ length: 600 }, (_, read) => (read % 2 === 0 ? RFC_8414 : PRM));
    expect((await readAll(alternated)).filter((status) => status !== 200)).toEqual([]);
    expectRateLimited(await http.get(PRM));
    expectRateLimited(await http.get(RFC_8414));
  });

  it('keeps 60 a minute for /v1/oauth/authorize, counted apart from the metadata: the 61st is the generic error', async () => {
    const outcomes: string[] = [];
    for (let attempt = 0; attempt < 61; attempt += 1) outcomes.push((await http.get('/v1/oauth/authorize').query(authorizeQuery())).headers['location'] ?? '');
    expect(outcomes.slice(0, 60).filter((location) => !location.startsWith('/oauth/'))).toEqual([]);
    expect(outcomes[60]?.startsWith('/oauth/error?reference=')).toBe(true);
  });
});
