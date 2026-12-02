import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryMcpAuthorizationCodeStore, InMemoryMcpAuthorizationTransactionStore } from '../../../../test/in-memory/in-memory-mcp-authorization.stores.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { McpAuthorizationFailedError } from '../../domain/mcp-authorization.errors.js';
import { ANTIGRAVITY_CLIENT_ID, CHATGPT_CLIENT_ID, CLAUDE_CODE_CLIENT_ID, CLAUDE_WEB_CLIENT_ID, CURSOR_CIMD_CLIENT_ID, CURSOR_CLIENT_ID, GEMINI_CLI_CLIENT_ID, MCP_REMOTE_CLIENT_ID } from '../../domain/mcp-oauth-clients.js';
import { MCP_AUTHORIZATION_CODE_TTL_SECONDS, MCP_AUTHORIZATION_TRANSACTION_TTL_SECONDS, McpAuthorization } from '../mcp-authorization.js';
import type { McpAuthorizationRequest } from '../mcp-authorization.js';
import type { AgentSignIn, McpAuthorizationTransaction, McpOrganization } from '../ports/mcp-authorization.js';

const ORIGIN = 'https://acme.desk.example.com';
const ORG: Option<McpOrganization> = Some({ tenantId: TEST_TENANT_ID, origin: ORIGIN });
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const ADA = '00000000-0000-7000-8000-0000000000a1';
const good: McpAuthorizationRequest = {
  responseType: 'code',
  clientId: CLAUDE_WEB_CLIENT_ID,
  redirectUri: 'https://claude.ai/api/mcp/auth_callback',
  codeChallenge: CHALLENGE,
  codeChallengeMethod: 'S256',
  resource: `${ORIGIN}/v1/mcp`,
  scope: 'mcp:tickets',
  state: 'client-state-1',
};

class SequentialSecrets {
  private n = 0;
  random(): string {
    this.n += 1;
    return `secret-${this.n}`;
  }
  digestOf(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
  sameDigest(a: string, b: string): boolean {
    return a === b;
  }
}

/** A transaction store where a sign-in binds the transaction in the instant between the cancel's read and its write: the race of «Cancelar» and a sign-in. */
class SignInWinsTheCancel extends InMemoryMcpAuthorizationTransactionStore {
  override async cancel(idHash: string, now: Date): Promise<Option<McpAuthorizationTransaction>> {
    await this.bindIdentity(idHash, { agentId: ADA, provider: 'acme-entra', subject: 'subject-of-ada' }, createHash('sha256').update('csrf-of-the-other-tab').digest('hex'), now);
    return super.cancel(idHash, now);
  }
}

const world = (
  overrides: { enabled?: boolean; enabledClients?: readonly string[]; tenantOfSignIn?: TenantId; signInRefusal?: 'RATE_LIMITED' | 'REFUSED'; agentActive?: boolean; preRegistered?: string; transactions?: InMemoryMcpAuthorizationTransactionStore } = {},
) => {
  const clock = new FakeClock(new Date('2026-11-07T12:00:00.000Z'));
  const transactions = overrides.transactions ?? new InMemoryMcpAuthorizationTransactionStore();
  const codes = new InMemoryMcpAuthorizationCodeStore();
  const entered: TenantId[] = [];
  const started: Parameters<AgentSignIn['start']>[0][] = [];
  const bridged: Parameters<AgentSignIn['identifyBridge']>[0][] = [];
  const state = { enabled: overrides.enabled ?? true, agentActive: overrides.agentActive ?? true, asked: [] as string[] };
  const signIn: AgentSignIn = {
    start: (input) => {
      started.push(input);
      if (overrides.signInRefusal === 'RATE_LIMITED') return Promise.resolve({ ok: false, kind: 'RATE_LIMITED', retryAfterSeconds: 7 });
      if (overrides.signInRefusal === 'REFUSED') return Promise.resolve({ ok: false, kind: 'REFUSED', reason: 'UNKNOWN_PROVIDER' });
      return Promise.resolve({ ok: true, authorizationUrl: `https://idp.example.com/authorize?ref=${input.reference}`, expiresAt: clock.now() });
    },
    identify: () =>
      overrides.signInRefusal === undefined
        ? Promise.resolve({ ok: true, tenantId: overrides.tenantOfSignIn ?? TEST_TENANT_ID, identity: { agentId: ADA, provider: 'acme-entra', subject: 'subject-of-ada' } })
        : Promise.resolve({ ok: false, kind: 'REFUSED', reason: 'NONCE_MISMATCH' }),
    identifyBridge: (input) => {
      bridged.push(input);
      if (overrides.signInRefusal === 'RATE_LIMITED') return Promise.resolve({ ok: false, kind: 'RATE_LIMITED', retryAfterSeconds: 7 });
      if (overrides.signInRefusal === 'REFUSED') return Promise.resolve({ ok: false, kind: 'REFUSED', reason: 'AGENT_UNAVAILABLE' });
      return Promise.resolve({ ok: true, identity: { agentId: ADA, provider: 'products', subject: 'product-user-ada' } });
    },
  };
  const actor = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [] } as const satisfies ActorRef;
  const authorization = new McpAuthorization({
    transactions,
    codes,
    secrets: new SequentialSecrets(),
    clients: { isEnabled: (client) => (state.asked.push(client), Promise.resolve(overrides.enabledClients === undefined ? state.enabled : overrides.enabledClients.includes(client))) },
    tenants: { enter: (tenantId) => (entered.push(tenantId), Promise.resolve(true)) },
    signIn,
    agents: { actorOf: () => Promise.resolve(state.agentActive ? Some(actor) : None) },
    directory: { agentDisplayName: () => Promise.resolve('Ada'), organizationName: () => Promise.resolve('Acme') },
    clock,
    ...(overrides.preRegistered !== undefined && { preRegisteredClaudeClientId: overrides.preRegistered }),
  });
  return { clock, transactions, codes, entered, started, bridged, state, authorization };
};

const failureOf = (result: Result<unknown, DomainError>): string => expectErr(result, McpAuthorizationFailedError).reason;

describe('McpAuthorization: /v1/oauth/authorize (ADR-0103 §2 step 1, §4, §5)', () => {
  it('keeps a transaction bound to the client, its redirect, the challenge, the resource and the state, and answers its reference', async () => {
    const { authorization, transactions } = world();
    const { transaction, browserBinding } = expectOk(await authorization.start(ORG, good));
    expect([transaction, browserBinding]).toEqual(['secret-1', 'secret-2']);
    expect(transactions.size()).toBe(1);
    const view = expectOk(await authorization.consent(transaction, browserBinding));
    expect(view).toEqual({ status: 'AWAITING_SIGN_IN', client: 'claude', clientName: 'Claude', redirectHost: 'claude.ai', organizationName: 'Acme', agentName: null, scopes: ['mcp:tickets'], expiresAt: new Date('2026-11-07T12:10:00.000Z') });
  });

  it('accepts Claude Code with a loopback redirect on any port', async () => {
    const { authorization } = world();
    expectOk(await authorization.start(ORG, { ...good, clientId: CLAUDE_CODE_CLIENT_ID, redirectUri: 'http://127.0.0.1:53111/callback' }));
  });

  it.each<[string, string, string, string, string]>([
    ['ChatGPT', CHATGPT_CLIENT_ID, 'https://chatgpt.com/connector_platform_oauth_redirect', 'chatgpt', 'chatgpt.com'],
    ['Antigravity', ANTIGRAVITY_CLIENT_ID, 'https://antigravity.google/oauth-callback', 'gemini', 'antigravity.google'],
    ['Cursor (CIMD)', CURSOR_CIMD_CLIENT_ID, 'http://localhost:8787/callback', 'cursor', 'localhost:8787'],
    ['Cursor (pre-registered)', CURSOR_CLIENT_ID, 'http://127.0.0.1:51234/callback', 'cursor', '127.0.0.1:51234'],
    ['Gemini CLI', GEMINI_CLI_CLIENT_ID, 'http://localhost:7777/oauth/callback', 'gemini', 'localhost:7777'],
    ['mcp-remote', MCP_REMOTE_CLIENT_ID, 'http://127.0.0.1:3335/oauth/callback', 'mcp-remote', '127.0.0.1:3335'],
  ])('ADR-0132: accepts %s, asks the switch of its own mcpClient and shows its name and redirect host', async (name, clientId, redirectUri, mcpClient, host) => {
    const { authorization, state } = world();
    const { transaction, browserBinding } = expectOk(await authorization.start(ORG, { ...good, clientId, redirectUri }));
    expect(state.asked).toEqual([mcpClient]);
    const view = expectOk(await authorization.consent(transaction, browserBinding));
    expect(view.client).toBe(mcpClient);
    expect([view.status === 'AWAITING_SIGN_IN' && view.clientName, view.redirectHost]).toEqual([name.startsWith('Cursor') ? 'Cursor' : name, host]);
  });

  it.each([
    ['ChatGPT without resource', { ...good, clientId: CHATGPT_CLIENT_ID, redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect', resource: undefined }, 'RESOURCE_MISMATCH'],
    ['Gemini CLI without resource', { ...good, clientId: GEMINI_CLI_CLIENT_ID, redirectUri: 'http://localhost:7777/oauth/callback', resource: undefined }, 'RESOURCE_MISMATCH'],
    ['a ChatGPT per-connection redirect', { ...good, clientId: CHATGPT_CLIENT_ID, redirectUri: 'https://chatgpt.com/connector/oauth/abc123' }, 'REDIRECT_URI_NOT_ALLOWED'],
    ['Cursor with the Cloud Agents redirect', { ...good, clientId: CURSOR_CLIENT_ID, redirectUri: 'https://www.cursor.com/agents/mcp/oauth/callback' }, 'REDIRECT_URI_NOT_ALLOWED'],
    ['Antigravity with the remote agents redirect', { ...good, clientId: ANTIGRAVITY_CLIENT_ID, redirectUri: 'https://antigravity.google.com/oauth/callback' }, 'REDIRECT_URI_NOT_ALLOWED'],
    ['Gemini CLI on the other loopback path', { ...good, clientId: GEMINI_CLI_CLIENT_ID, redirectUri: 'http://localhost:7777/callback' }, 'REDIRECT_URI_NOT_ALLOWED'],
    ['Cursor on the Gemini loopback path', { ...good, clientId: CURSOR_CLIENT_ID, redirectUri: 'http://localhost:7777/oauth/callback' }, 'REDIRECT_URI_NOT_ALLOWED'],
    ['the pre-registered id of plan B on a ChatGPT redirect', { ...good, clientId: 'tasuke-claude', redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect' }, 'REDIRECT_URI_NOT_ALLOWED'],
  ] as [string, McpAuthorizationRequest, string][])('ADR-0132 §4, §5: refuses %s', async (_, request, reason) => {
    const { authorization, transactions } = world({ preRegistered: 'tasuke-claude' });
    expect(failureOf(await authorization.start(ORG, request))).toBe(reason);
    expect(transactions.size()).toBe(0);
  });

  it('ADR-0132 §1: refuses a client the organization did not enable even when another one is on, asking the switch of its own mcpClient', async () => {
    const { authorization, state } = world({ enabledClients: ['claude'] });
    expectOk(await authorization.start(ORG, good));
    state.asked.length = 0;
    expect(failureOf(await authorization.start(ORG, { ...good, clientId: GEMINI_CLI_CLIENT_ID, redirectUri: 'http://localhost:7777/oauth/callback' }))).toBe('CLIENT_DISABLED');
    expect(state.asked).toEqual(['gemini']);
  });

  it('accepts the configured pre-registered client id of plan B, with the Claude web redirects', async () => {
    const { authorization } = world({ preRegistered: 'tasuke-claude' });
    expectOk(await authorization.start(ORG, { ...good, clientId: 'tasuke-claude' }));
  });

  it.each<[string, McpAuthorizationRequest, string]>([
    ['an unknown client', { ...good, clientId: 'https://evil.example.com/meta' }, 'UNKNOWN_CLIENT'],
    ['no client', { ...good, clientId: undefined }, 'UNKNOWN_CLIENT'],
    ['another redirect', { ...good, redirectUri: 'https://claude.ai/api/mcp/auth_callback2' }, 'REDIRECT_URI_NOT_ALLOWED'],
    ['a loopback redirect for Claude web', { ...good, redirectUri: 'http://localhost:5000/callback' }, 'REDIRECT_URI_NOT_ALLOWED'],
    ['response_type token', { ...good, responseType: 'token' }, 'UNSUPPORTED_RESPONSE_TYPE'],
    ['PKCE plain', { ...good, codeChallengeMethod: 'plain' }, 'PKCE_REQUIRED'],
    ['no challenge', { ...good, codeChallenge: undefined }, 'PKCE_REQUIRED'],
    ['a malformed challenge', { ...good, codeChallenge: 'short' }, 'PKCE_REQUIRED'],
    ['the resource of another organization', { ...good, resource: 'https://other.desk.example.com/v1/mcp' }, 'RESOURCE_MISMATCH'],
    ['no resource', { ...good, resource: undefined }, 'RESOURCE_MISMATCH'],
    ['a resource with a trailing slash', { ...good, resource: `${ORIGIN}/v1/mcp/` }, 'RESOURCE_MISMATCH'],
    ['a scope that does not exist', { ...good, scope: 'mcp:tickets mcp:attachments' }, 'INVALID_SCOPE'],
    ['no state', { ...good, state: undefined }, 'STATE_REQUIRED'],
  ])('refuses %s with the one generic failure', async (_, request, reason) => {
    const { authorization, transactions } = world();
    expect(failureOf(await authorization.start(ORG, request))).toBe(reason);
    expect(transactions.size()).toBe(0);
  });

  it('refuses an organization the host does not name, and a client the organization did not enable in mcpClients', async () => {
    expect(failureOf(await world().authorization.start(None, good))).toBe('UNKNOWN_ORGANIZATION');
    expect(failureOf(await world({ enabled: false }).authorization.start(ORG, good))).toBe('CLIENT_DISABLED');
  });
});

describe('McpAuthorization: sign-in with the purpose MCP_AUTHORIZATION and the consent (ADR-0103 §2 steps 2-5)', () => {
  const signedIn = async (overrides: Parameters<typeof world>[0] = {}) => {
    const w = world(overrides);
    const { transaction, browserBinding: browser } = expectOk(await w.authorization.start(ORG, good));
    return { ...w, transaction, browser };
  };

  it('starts the sign-in with the transaction as its purpose, in the organization of the transaction, and the hosted panel origin', async () => {
    const { authorization, transaction, started, entered, browser } = await signedIn();
    const result = expectOk(await authorization.startSignIn({ reference: transaction, browser, provider: 'acme-entra', redirectUri: `${ORIGIN}/auth/callback`, redirectOrigin: (issuer) => issuer }));
    expect(result.authorizationUrl).toContain('https://idp.example.com/authorize');
    expect(started).toEqual([{ tenantId: TEST_TENANT_ID, reference: createHash('sha256').update(transaction).digest('hex'), provider: 'acme-entra', redirectUri: `${ORIGIN}/auth/callback`, redirectOrigin: ORIGIN }]);
    expect(entered).toEqual([TEST_TENANT_ID]);
  });

  it('binds the verified identity once, answers a CSRF token, and shows the agent in the consent', async () => {
    const { authorization, transaction, browser } = await signedIn();
    const { csrfToken } = expectOk(await authorization.bindSignIn({ reference: transaction, browser, state: 's', code: 'c' }));
    expect(csrfToken).toBe('secret-3');
    expect(expectOk(await authorization.consent(transaction, browser))).toMatchObject({ status: 'AWAITING_CONSENT', agentName: 'Ada' });
    expect(failureOf(await authorization.bindSignIn({ reference: transaction, browser, state: 's', code: 'c' }))).toBe('TRANSACTION_SIGNED_IN');
    expect(failureOf(await authorization.startSignIn({ reference: transaction, browser, provider: 'acme-entra', redirectUri: 'x' }))).toBe('TRANSACTION_SIGNED_IN');
  });

  it('binds a sign-in of the product-users bridge in the organization of the transaction, once, without the provider round trip (ADR-0103 §2 step 2)', async () => {
    const { authorization, transaction, browser, bridged } = await signedIn();
    const { csrfToken } = expectOk(await authorization.bindBridgeSignIn({ reference: transaction, browser, token: 'product-token' }));
    expect(bridged).toEqual([{ tenantId: TEST_TENANT_ID, token: 'product-token' }]);
    expect(expectOk(await authorization.consent(transaction, browser))).toMatchObject({ status: 'AWAITING_CONSENT', agentName: 'Ada' });
    expect(failureOf(await authorization.bindBridgeSignIn({ reference: transaction, browser, token: 'product-token' }))).toBe('TRANSACTION_SIGNED_IN');
    expect(failureOf(await authorization.bindSignIn({ reference: transaction, browser, state: 's', code: 'c' }))).toBe('TRANSACTION_SIGNED_IN');
    const back = new URL(expectOk(await authorization.decide({ reference: transaction, browser, csrfToken, approve: true })).redirectTo);
    expect(back.searchParams.get('code')).not.toBeNull();
  });

  it('refuses a bridge sign-in from another browser, keeps its rate limit apart (429) and folds every other refusal into the generic failure', async () => {
    const other = await signedIn();
    expect(failureOf(await other.authorization.bindBridgeSignIn({ reference: other.transaction, browser: 'another-browser', token: 't' }))).toBe('BROWSER_MISMATCH');
    expect(other.bridged).toEqual([]);
    const limited = await signedIn({ signInRefusal: 'RATE_LIMITED' });
    expectErr(await limited.authorization.bindBridgeSignIn({ reference: limited.transaction, browser: limited.browser, token: 't' }), RateLimitedError);
    const refused = await signedIn({ signInRefusal: 'REFUSED' });
    expect(failureOf(await refused.authorization.bindBridgeSignIn({ reference: refused.transaction, browser: refused.browser, token: 't' }))).toBe('SIGN_IN_REFUSED');
  });

  it('refuses a sign-in of another organization (cross-organization)', async () => {
    const { authorization, transaction, browser } = await signedIn({ tenantOfSignIn: OTHER_TENANT_ID });
    expect(failureOf(await authorization.bindSignIn({ reference: transaction, browser, state: 's', code: 'c' }))).toBe('TENANT_MISMATCH');
  });

  it('keeps the rate limit of the sign-in apart (429) and folds every other refusal into the generic failure', async () => {
    const limited = await signedIn({ signInRefusal: 'RATE_LIMITED' });
    expectErr(await limited.authorization.startSignIn({ reference: limited.transaction, browser: limited.browser, provider: 'p', redirectUri: 'x' }), RateLimitedError);
    const refused = await signedIn({ signInRefusal: 'REFUSED' });
    expect(failureOf(await refused.authorization.startSignIn({ reference: refused.transaction, browser: refused.browser, provider: 'p', redirectUri: 'x' }))).toBe('SIGN_IN_REFUSED');
    expect(failureOf(await refused.authorization.bindSignIn({ reference: refused.transaction, browser: refused.browser, state: 's', code: 'c' }))).toBe('SIGN_IN_REFUSED');
  });

  it('approves with the CSRF token: a single-use code of 60 s bound to the client, redirect, challenge and resource, and the client redirect with code, state and iss', async () => {
    const { authorization, transaction, codes, clock, browser } = await signedIn();
    const { csrfToken } = expectOk(await authorization.bindSignIn({ reference: transaction, browser, state: 's', code: 'c' }));
    const { redirectTo } = expectOk(await authorization.decide({ reference: transaction, browser, csrfToken, approve: true }));
    const back = new URL(redirectTo);
    expect([back.origin + back.pathname, back.searchParams.get('code'), back.searchParams.get('state'), back.searchParams.get('iss')]).toEqual(['https://claude.ai/api/mcp/auth_callback', 'secret-4', 'client-state-1', ORIGIN]);
    const [code] = codes.all();
    expect(code).toMatchObject({ codeHash: createHash('sha256').update('secret-4').digest('hex'), clientId: CLAUDE_WEB_CLIENT_ID, redirectUri: good.redirectUri, codeChallenge: CHALLENGE, resource: `${ORIGIN}/v1/mcp`, identity: { agentId: ADA, provider: 'acme-entra' } });
    expect(code?.expiresAt.getTime()).toBe(clock.now().getTime() + MCP_AUTHORIZATION_CODE_TTL_SECONDS * 1000);
    // The transaction was taken: deciding again is the generic failure.
    expect(failureOf(await authorization.decide({ reference: transaction, browser, csrfToken, approve: true }))).toBe('UNKNOWN_TRANSACTION');
  });

  it('denies: back to the client with error=access_denied, state and iss, and no code', async () => {
    const { authorization, transaction, codes, browser } = await signedIn();
    const { csrfToken } = expectOk(await authorization.bindSignIn({ reference: transaction, browser, state: 's', code: 'c' }));
    const back = new URL(expectOk(await authorization.decide({ reference: transaction, browser, csrfToken, approve: false })).redirectTo);
    expect([back.searchParams.get('error'), back.searchParams.get('state'), back.searchParams.get('iss'), back.searchParams.get('code')]).toEqual(['access_denied', 'client-state-1', ORIGIN, null]);
    expect(codes.all()).toEqual([]);
  });

  it('refuses a decision without the CSRF token of the transaction, before the sign-in, and once expired', async () => {
    const { authorization, transaction, clock, browser } = await signedIn();
    expect(failureOf(await authorization.decide({ reference: transaction, browser, csrfToken: 'x', approve: true }))).toBe('TRANSACTION_AWAITING_SIGN_IN');
    expectOk(await authorization.bindSignIn({ reference: transaction, browser, state: 's', code: 'c' }));
    expect(failureOf(await authorization.decide({ reference: transaction, browser, csrfToken: 'forged', approve: true }))).toBe('CSRF_MISMATCH');
    clock.advance({ seconds: MCP_AUTHORIZATION_TRANSACTION_TTL_SECONDS });
    expect(failureOf(await authorization.consent(transaction, browser))).toBe('UNKNOWN_TRANSACTION');
  });

  it('binds the transaction to the browser that started it: without its binding, or with another, every step is the generic failure', async () => {
    const { authorization, transaction, browser, codes } = await signedIn();
    for (const other of [undefined, 'secret-99']) {
      expect(failureOf(await authorization.consent(transaction, other))).toBe('BROWSER_MISMATCH');
      expect(failureOf(await authorization.startSignIn({ reference: transaction, browser: other, provider: 'acme-entra', redirectUri: 'x' }))).toBe('BROWSER_MISMATCH');
      expect(failureOf(await authorization.bindSignIn({ reference: transaction, browser: other, state: 's', code: 'c' }))).toBe('BROWSER_MISMATCH');
    }
    const { csrfToken } = expectOk(await authorization.bindSignIn({ reference: transaction, browser, state: 's', code: 'c' }));
    expect(failureOf(await authorization.decide({ reference: transaction, browser: 'secret-99', csrfToken, approve: true }))).toBe('BROWSER_MISMATCH');
    expect(failureOf(await authorization.decide({ reference: transaction, browser: undefined, csrfToken, approve: false }))).toBe('BROWSER_MISMATCH');
    expect(codes.all()).toEqual([]);
    expectOk(await authorization.decide({ reference: transaction, browser, csrfToken, approve: true }));
  });

  it('cancels before the sign-in: back to the client with error=access_denied, and the transaction is gone', async () => {
    const { authorization, transaction, browser, transactions } = await signedIn();
    const back = new URL(expectOk(await authorization.decide({ reference: transaction, browser, csrfToken: undefined, approve: false })).redirectTo);
    expect([back.searchParams.get('error'), back.searchParams.get('state'), back.searchParams.get('iss')]).toEqual(['access_denied', 'client-state-1', ORIGIN]);
    expect(transactions.size()).toBe(0);
  });

  it('cancels nothing when a sign-in binds the transaction while «Cancelar» is on its way: the CSRF token decides from then on', async () => {
    const { authorization, transaction, browser, transactions } = await signedIn({ transactions: new SignInWinsTheCancel() });
    expect(failureOf(await authorization.decide({ reference: transaction, browser, csrfToken: undefined, approve: false }))).toBe('TRANSACTION_SIGNED_IN');
    expect(transactions.size()).toBe(1);
    expectOk(await authorization.decide({ reference: transaction, browser, csrfToken: 'csrf-of-the-other-tab', approve: false }));
    expect(transactions.size()).toBe(0);
  });

  it('requires the CSRF token to deny once an identity is bound', async () => {
    const { authorization, transaction, browser } = await signedIn();
    expectOk(await authorization.bindSignIn({ reference: transaction, browser, state: 's', code: 'c' }));
    expect(failureOf(await authorization.decide({ reference: transaction, browser, csrfToken: undefined, approve: false }))).toBe('CSRF_MISMATCH');
  });

  it('issues no code when the client was disabled or the agent deactivated meanwhile, and sends the client back with access_denied', async () => {
    for (const change of ['client', 'agent'] as const) {
      const { authorization, transaction, codes, state, browser } = await signedIn();
      const { csrfToken } = expectOk(await authorization.bindSignIn({ reference: transaction, browser, state: 's', code: 'c' }));
      if (change === 'client') state.enabled = false;
      else state.agentActive = false;
      const decided = expectOk(await authorization.decide({ reference: transaction, browser, csrfToken, approve: true }));
      expect(decided.refusal).toBe(change === 'client' ? 'CLIENT_DISABLED' : 'AGENT_UNAVAILABLE');
      const back = new URL(decided.redirectTo);
      expect([back.searchParams.get('error'), back.searchParams.get('code'), back.searchParams.get('state'), back.searchParams.get('iss')]).toEqual(['access_denied', null, 'client-state-1', ORIGIN]);
      expect(codes.all()).toEqual([]);
    }
  });
});
