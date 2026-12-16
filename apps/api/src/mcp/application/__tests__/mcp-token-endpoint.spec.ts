import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { BudgetRateLimiter, UnlimitedRateLimiter } from '../../../../test/fakes/fake-rate-limiter.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryMcpAuthorizationCodeStore } from '../../../../test/in-memory/in-memory-mcp-authorization.stores.js';
import { InMemoryMcpGrantRepository } from '../../../../test/in-memory/in-memory-mcp-grant.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { AuthenticationFailedError, RateLimitedError } from '../../../identity/domain/identity.errors.js';
import { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { McpGrant } from '../../domain/mcp-grant.js';
import { MCP_GRANT_ISSUED, MCP_GRANT_MAX_SECONDS, MCP_GRANT_REVOKED, MCP_REFRESH_GRACE_SECONDS, MCP_REFRESH_IDLE_SECONDS } from '../../domain/mcp-grant.js';
import { McpSigningKeyUnavailableError, McpTokenRefusedError, McpTokenServerError } from '../../domain/mcp-token.errors.js';
import { CLAUDE_CODE_CLIENT_ID, CLAUDE_WEB_CLIENT_ID } from '../../domain/mcp-oauth-clients.js';
import { McpTokenEndpoint } from '../mcp-token-endpoint.js';
import type { McpTokenRequest } from '../mcp-token-endpoint.js';
import type { McpAccessTokenContent, McpAccessTokenVerifier } from '../ports/mcp-access-tokens.js';
import type { McpOrganization } from '../ports/mcp-authorization.js';
import type { GeneratedMcpRefreshToken, McpRefreshTokens } from '../ports/mcp-refresh-tokens.js';

/** Refresh tokens with the port's semantics: random first tokens, successors derived from (grant, presented hash), hashes for well-shaped tokens only. */
class DerivedRefreshTokens implements McpRefreshTokens {
  private readonly of = (secret: string): GeneratedMcpRefreshToken => ({ plaintext: `tmr_${secret}`, hash: digest(secret) });
  generate(): GeneratedMcpRefreshToken {
    return this.of(randomBytes(32).toString('base64url'));
  }
  successorOf(grantId: string, presentedHash: string): GeneratedMcpRefreshToken {
    return this.of(createHash('sha256').update(`${grantId}:${presentedHash}`).digest('base64url'));
  }
  hashOf(presented: string): string | undefined {
    const match = /^tmr_([A-Za-z0-9_-]{43})$/.exec(presented);
    return match === null ? undefined : digest(match[1] as string);
  }
}

const ORIGIN = 'https://acme.desk.example.com';
const ORG: Option<McpOrganization> = Some({ tenantId: TEST_TENANT_ID, origin: ORIGIN });
const ADA = '00000000-0000-7000-8000-0000000000a1';
const REDIRECT = 'http://127.0.0.1:53111/callback';
// RFC 7636 Appendix B.
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const START = new Date('2026-11-08T12:00:00.000Z');
const digest = (value: string): string => createHash('sha256').update(value).digest('hex');

/** Grants whose every save of a grant already kept loses a race, as when other writers keep winning: a revocation can never be kept. */
class StaleGrants extends InMemoryMcpGrantRepository {
  stale = false;
  override save(grant: McpGrant): Promise<Result<void, ConcurrencyError>> {
    if (this.stale && grant.version > 0) return Promise.resolve(Err(new ConcurrencyError('McpGrant', grant.id)));
    return super.save(grant);
  }
}

/** Grants whose next keeping of a NEW grant loses a race every time it is tried (`conflicting`), as when another authorization of the agent keeps winning. */
class ConflictingGrants extends InMemoryMcpGrantRepository {
  conflicting = false;
  override save(grant: McpGrant): Promise<Result<void, ConcurrencyError>> {
    if (this.conflicting && grant.version === 0) return Promise.resolve(Err(new ConcurrencyError('McpGrant', grant.id)));
    return super.save(grant);
  }
  override issue(grant: McpGrant, replacing: Option<McpGrant>): Promise<Result<void, ConcurrencyError>> {
    if (this.conflicting) return Promise.resolve(Err(new ConcurrencyError('McpGrant', grant.id)));
    return super.issue(grant, replacing);
  }
}

const world = (grants: InMemoryMcpGrantRepository = new InMemoryMcpGrantRepository()) => {
  const clock = new FakeClock(START);
  const codes = new InMemoryMcpAuthorizationCodeStore();
  const signed: McpAccessTokenContent[] = [];
  const standing = { clientEnabled: true, providerUsable: true, agentHolds: true, signing: true as boolean | 'NO_MASTER_KEY' | 'KEY_UNAVAILABLE' };
  const logger = new FakeAppLogger();
  // The verifier's port with its own refusal (AuthenticationFailedError), over the tokens this test signed.
  const verifier: McpAccessTokenVerifier = {
    verify: (token) => {
      const content = signed[Number(token.replace('access-', '')) - 1];
      return Promise.resolve(content === undefined ? Err(new AuthenticationFailedError('UNKNOWN_KEY')) : Ok({ kid: 'k', subject: content.subject, claims: content.claims }));
    },
  };
  let limiter: BudgetRateLimiter | UnlimitedRateLimiter = new UnlimitedRateLimiter();
  const limiterKeys: string[] = [];
  const endpoint = new McpTokenEndpoint({
    codes,
    grants,
    refreshTokens: new DerivedRefreshTokens(),
    digestOf: digest,
    clients: { isEnabled: () => Promise.resolve(standing.clientEnabled) },
    standing: { providerUsable: () => Promise.resolve(standing.providerUsable), agentHolds: () => Promise.resolve(standing.agentHolds) },
    signer: {
      sign: (content) => {
        if (standing.signing === false || standing.signing === 'NO_MASTER_KEY') return Promise.resolve(Err(new SecretSealingNotConfiguredError()));
        if (standing.signing === 'KEY_UNAVAILABLE') return Promise.resolve(Err(new McpSigningKeyUnavailableError()));
        signed.push(content);
        return Promise.resolve(Ok({ accessToken: `access-${signed.length}`, expiresIn: 900 }));
      },
    },
    verifier,
    limiter: { consume: (key) => (limiterKeys.push(key), limiter.consume(key)), refund: () => Promise.resolve() },
    contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
    logger,
  });
  const saveCode = async (code = 'code-1', overrides: Partial<{ clientId: string; redirectUri: string; resource: string }> = {}) => {
    await codes.save({
      codeHash: digest(code),
      clientId: overrides.clientId ?? CLAUDE_CODE_CLIENT_ID,
      mcpClient: 'claude',
      redirectUri: overrides.redirectUri ?? REDIRECT,
      codeChallenge: CHALLENGE,
      resource: overrides.resource ?? `${ORIGIN}/v1/mcp`,
      scopes: ['mcp:tickets'],
      identity: { agentId: ADA, provider: 'acme-entra', subject: 'subject-of-ada' },
      createdAt: clock.now(),
      expiresAt: new Date(clock.now().getTime() + 60_000),
    });
  };
  const exchange: McpTokenRequest = { grantType: 'authorization_code', clientId: CLAUDE_CODE_CLIENT_ID, code: 'code-1', codeVerifier: VERIFIER, redirectUri: REDIRECT, resource: `${ORIGIN}/v1/mcp` };
  const refresh = (refreshToken: string, overrides: Partial<McpTokenRequest> = {}): McpTokenRequest => ({ grantType: 'refresh_token', clientId: CLAUDE_CODE_CLIENT_ID, refreshToken, ...overrides });
  return { clock, codes, grants, signed, standing, logger, endpoint, saveCode, exchange, refresh, limiterKeys, setLimiter: (next: BudgetRateLimiter) => (limiter = next) };
};

const refusalOf = (result: Result<unknown, DomainError>): [string, string] => {
  const error = expectErr(result, McpTokenRefusedError);
  return [error.error, error.reason];
};
/** A fault of the server (RFC 6749 `server_error`): its own error, never a refusal of the client's request. */
const faultOf = (result: Result<unknown, DomainError>): string => expectErr(result, McpTokenServerError).reason;

describe('McpTokenEndpoint: authorization_code (ADR-0103 §3, §4)', () => {
  it('redeems the code once: a grant with the identity it was authorized with, an access token for the organization, a refresh token kept as its hash', async () => {
    const w = world();
    await w.saveCode();
    const tokens = expectOk(await w.endpoint.exchange(ORG, w.exchange));
    expect(tokens).toMatchObject({ accessToken: 'access-1', expiresIn: 900, scope: 'mcp:tickets' });
    expect(tokens.refreshToken).toMatch(/^tmr_[A-Za-z0-9_-]{43}$/);
    const [grant] = w.grants.snapshots();
    expect(grant).toMatchObject({ agentId: ADA, mcpClient: 'claude', clientId: CLAUDE_CODE_CLIENT_ID, provider: 'acme-entra', subject: 'subject-of-ada', scopes: ['mcp:tickets'], revokedAt: null });
    expect(JSON.stringify(grant)).not.toContain(tokens.refreshToken);
    expect(w.signed).toEqual([{ issuer: ORIGIN, audience: `${ORIGIN}/v1/mcp`, subject: ADA, claims: { tid: TEST_TENANT_ID, client_id: CLAUDE_CODE_CLIENT_ID, scope: 'mcp:tickets', gid: grant?.id } }]);
    expect(w.grants.outbox.map((event) => event.type)).toEqual([MCP_GRANT_ISSUED]);
  });

  it('verifies PKCE S256 with the RFC 7636 vectors', async () => {
    const w = world();
    await w.saveCode();
    expect(refusalOf(await w.endpoint.exchange(ORG, { ...w.exchange, codeVerifier: `${VERIFIER.slice(0, -1)}x` }))).toEqual(['invalid_grant', 'PKCE_MISMATCH']);
    // The code was spent by the failed attempt: presenting it again is a second use.
    expect(refusalOf(await w.endpoint.exchange(ORG, w.exchange))).toEqual(['invalid_grant', 'CODE_REUSED']);
  });

  it.each<[string, Partial<McpTokenRequest>, [string, string]]>([
    ['another client', { clientId: CLAUDE_WEB_CLIENT_ID }, ['invalid_grant', 'CLIENT_MISMATCH']],
    ['another redirect URI', { redirectUri: 'http://127.0.0.1:53112/callback' }, ['invalid_grant', 'REDIRECT_URI_MISMATCH']],
    ['another resource', { resource: 'https://other.desk.example.com/v1/mcp' }, ['invalid_target', 'RESOURCE_MISMATCH']],
  ])('refuses a code presented for %s', async (_, override, refusal) => {
    const w = world();
    await w.saveCode();
    expect(refusalOf(await w.endpoint.exchange(ORG, { ...w.exchange, ...override }))).toEqual(refusal);
    expect(w.grants.snapshots()).toEqual([]);
  });

  it.each<[string, Partial<McpTokenRequest>, [string, string]]>([
    ['no grant type', { grantType: undefined }, ['invalid_request', 'GRANT_TYPE_MISSING']],
    ['the implicit grant', { grantType: 'password' }, ['unsupported_grant_type', 'UNSUPPORTED_GRANT_TYPE']],
    ['no client id', { clientId: undefined }, ['invalid_request', 'CLIENT_ID_MISSING']],
    ['a client off the list', { clientId: 'https://evil.example.com/meta' }, ['invalid_client', 'UNKNOWN_CLIENT']],
    ['no code', { code: undefined }, ['invalid_request', 'CODE_MISSING']],
    ['no verifier', { codeVerifier: undefined }, ['invalid_request', 'CODE_VERIFIER_MISSING']],
    ['no redirect URI', { redirectUri: undefined }, ['invalid_request', 'REDIRECT_URI_MISSING']],
    ['an unknown code', { code: 'never-issued' }, ['invalid_grant', 'CODE_UNKNOWN']],
  ])('refuses a request with %s', async (_, override, refusal) => {
    const w = world();
    await w.saveCode();
    expect(refusalOf(await w.endpoint.exchange(ORG, { ...w.exchange, ...override }))).toEqual(refusal);
  });

  it('refuses a code once it is older than 60 s, and an organization the host does not name', async () => {
    const w = world();
    await w.saveCode();
    w.clock.advance({ seconds: 60 });
    expect(refusalOf(await w.endpoint.exchange(ORG, w.exchange))).toEqual(['invalid_grant', 'CODE_UNKNOWN']);
    expect(refusalOf(await w.endpoint.exchange(None, w.exchange))).toEqual(['invalid_grant', 'UNKNOWN_ORGANIZATION']);
  });

  it('revokes what a code issued when it is presented a second time (RFC 6749 §4.1.2)', async () => {
    const w = world();
    await w.saveCode();
    const { refreshToken } = expectOk(await w.endpoint.exchange(ORG, w.exchange));
    expect(refusalOf(await w.endpoint.exchange(ORG, w.exchange))).toEqual(['invalid_grant', 'CODE_REUSED']);
    expect(w.grants.snapshots()[0]).toMatchObject({ revokedReason: 'CODE_REUSED' });
    expect(refusalOf(await w.endpoint.exchange(ORG, w.refresh(refreshToken)))).toEqual(['invalid_grant', 'GRANT_REVOKED']);
  });

  it('spends a code for one of two concurrent redemptions only, and the grant that one issued ends revoked (the second use)', async () => {
    const w = world();
    await w.saveCode();
    const outcomes = await Promise.all([w.endpoint.exchange(ORG, w.exchange), w.endpoint.exchange(ORG, w.exchange)]);
    expect(outcomes.map((outcome) => refusalOf(outcome))).toEqual([['invalid_grant', 'CODE_REUSED'], ['invalid_grant', 'CODE_REUSED']]);
    expect(w.grants.snapshots().map((grant) => grant.revokedReason)).toEqual(['CODE_REUSED']);
  });

  it('replaces the grant of the same agent and client: one grant per agent and client', async () => {
    const w = world();
    await w.saveCode('code-1');
    const first = expectOk(await w.endpoint.exchange(ORG, w.exchange));
    await w.saveCode('code-2');
    expectOk(await w.endpoint.exchange(ORG, { ...w.exchange, code: 'code-2' }));
    expect(w.grants.snapshots().map((grant) => grant.revokedReason)).toEqual(['REPLACED', null]);
    expect(refusalOf(await w.endpoint.exchange(ORG, w.refresh(first.refreshToken)))).toEqual(['invalid_grant', 'GRANT_REVOKED']);
  });

  it.each([
    ['the client was disabled', 'clientEnabled', 'CLIENT_DISABLED'],
    ['the provider was disabled', 'providerUsable', 'PROVIDER_DISABLED'],
    ['the agent no longer holds the identity', 'agentHolds', 'AGENT_UNAVAILABLE'],
  ] as const)('issues nothing when %s since the consent', async (_, flag, reason) => {
    const w = world();
    await w.saveCode();
    w.standing[flag] = false;
    expect(refusalOf(await w.endpoint.exchange(ORG, w.exchange))).toEqual(['invalid_grant', reason]);
    expect(w.grants.snapshots()).toEqual([]);
  });

  it.each(['NO_MASTER_KEY', 'KEY_UNAVAILABLE'] as const)('answers a fault of the server and keeps nothing when the access token cannot be signed (%s)', async (signing) => {
    const w = world();
    await w.saveCode();
    w.standing.signing = signing;
    expect(faultOf(await w.endpoint.exchange(ORG, w.exchange))).toBe('SIGNING_UNAVAILABLE');
    expect(w.grants.snapshots()).toEqual([]);
  });

  it('says so in the log when the grant a reused code issued cannot be revoked (every save lost a race)', async () => {
    const grants = new StaleGrants();
    const w = world(grants);
    await w.saveCode();
    expectOk(await w.endpoint.exchange(ORG, w.exchange));
    grants.stale = true;
    expect(refusalOf(await w.endpoint.exchange(ORG, w.exchange))).toEqual(['invalid_grant', 'CODE_REUSED']);
    const [grant] = w.grants.snapshots();
    expect(grant?.revokedAt).toBeNull();
    expect(w.logger.errors).toEqual([{ event: 'mcp_grant_revocation_gave_up', fields: { grantId: grant?.id, reason: 'CODE_REUSED' } }]);
  });

  it('counts per client and agent (ADR-0103 §8)', async () => {
    const w = world();
    w.setLimiter(new BudgetRateLimiter(0));
    await w.saveCode();
    expectErr(await w.endpoint.exchange(ORG, w.exchange), RateLimitedError);
    expect(w.limiterKeys).toEqual([`claude:${ADA}`]);
  });

  it('leaves the code redeemable when the request is rate limited: a 429 spends nothing', async () => {
    const w = world();
    w.setLimiter(new BudgetRateLimiter(0));
    await w.saveCode();
    expectErr(await w.endpoint.exchange(ORG, w.exchange), RateLimitedError);
    w.setLimiter(new BudgetRateLimiter(1));
    expectOk(await w.endpoint.exchange(ORG, w.exchange));
    expect(w.grants.snapshots()).toHaveLength(1);
  });

  it('keeps the previous grant usable when the grant that replaces it cannot be kept', async () => {
    const grants = new ConflictingGrants();
    const w = world(grants);
    await w.saveCode('code-1');
    const first = expectOk(await w.endpoint.exchange(ORG, w.exchange));
    grants.conflicting = true;
    await w.saveCode('code-2');
    expect(faultOf(await w.endpoint.exchange(ORG, { ...w.exchange, code: 'code-2' }))).toBe('GRANT_CONFLICT');
    expect(w.grants.snapshots().map((grant) => grant.revokedAt)).toEqual([null]);
    grants.conflicting = false;
    expectOk(await w.endpoint.exchange(ORG, w.refresh(first.refreshToken)));
  });
});

describe('McpTokenEndpoint: refresh_token (ADR-0103 §3, as ADR-0040 §3-§4)', () => {
  const authorized = async () => {
    const w = world();
    await w.saveCode();
    const tokens = expectOk(await w.endpoint.exchange(ORG, w.exchange));
    return { ...w, tokens };
  };

  it('rotates on every use: a new refresh token and a new access token; the presented one is retired', async () => {
    const w = await authorized();
    w.clock.advance({ minutes: 14 });
    const next = expectOk(await w.endpoint.exchange(ORG, w.refresh(w.tokens.refreshToken)));
    expect(next.refreshToken).not.toBe(w.tokens.refreshToken);
    expect(next.accessToken).toBe('access-2');
    expect(w.grants.snapshots()[0]?.retiredHashes).toHaveLength(1);
    expectOk(await w.endpoint.exchange(ORG, w.refresh(next.refreshToken)));
  });

  it('answers the SAME successor to the token retired a moment ago (30 s), and revokes the grant after that (REUSE_DETECTED)', async () => {
    const w = await authorized();
    const first = expectOk(await w.endpoint.exchange(ORG, w.refresh(w.tokens.refreshToken)));
    w.clock.advance({ seconds: MCP_REFRESH_GRACE_SECONDS });
    const retry = expectOk(await w.endpoint.exchange(ORG, w.refresh(w.tokens.refreshToken)));
    expect(retry.refreshToken).toBe(first.refreshToken);
    w.clock.advance({ seconds: 1 });
    expect(refusalOf(await w.endpoint.exchange(ORG, w.refresh(w.tokens.refreshToken)))).toEqual(['invalid_grant', 'REUSE_DETECTED']);
    expect(w.grants.snapshots()[0]).toMatchObject({ revokedReason: 'REUSE_DETECTED' });
    expect(w.grants.outbox.map((event) => event.type)).toEqual([MCP_GRANT_ISSUED, MCP_GRANT_REVOKED]);
    expect(refusalOf(await w.endpoint.exchange(ORG, w.refresh(first.refreshToken)))).toEqual(['invalid_grant', 'GRANT_REVOKED']);
  });

  it('issues the access token with the scope a refresh narrows to (RFC 6749 §6), and keeps the grant\'s scopes', async () => {
    const w = await authorized();
    const next = expectOk(await w.endpoint.exchange(ORG, w.refresh(w.tokens.refreshToken, { scope: 'mcp:tickets' })));
    expect(next.scope).toBe('mcp:tickets');
    expect(w.signed.at(-1)?.claims).toMatchObject({ scope: 'mcp:tickets' });
    expect(w.grants.snapshots()[0]?.scopes).toEqual(['mcp:tickets']);
  });

  it('answers two concurrent refreshes with the same token with the same successor', async () => {
    const w = await authorized();
    const [a, b] = await Promise.all([w.endpoint.exchange(ORG, w.refresh(w.tokens.refreshToken)), w.endpoint.exchange(ORG, w.refresh(w.tokens.refreshToken))]);
    expect(expectOk(a).refreshToken).toBe(expectOk(b).refreshToken);
    expect(w.grants.snapshots()[0]?.revokedAt).toBeNull();
  });

  it('ends 30 days without use and 90 days after the authorization', async () => {
    const idle = await authorized();
    idle.clock.advance({ seconds: MCP_REFRESH_IDLE_SECONDS });
    expect(refusalOf(await idle.endpoint.exchange(ORG, idle.refresh(idle.tokens.refreshToken)))).toEqual(['invalid_grant', 'GRANT_EXPIRED']);
    const busy = await authorized();
    let token = busy.tokens.refreshToken;
    for (let day = 0; day < 89; day += 1) {
      busy.clock.advance({ minutes: 24 * 60 });
      token = expectOk(await busy.endpoint.exchange(ORG, busy.refresh(token))).refreshToken;
    }
    busy.clock.advance({ seconds: MCP_GRANT_MAX_SECONDS - 89 * 86_400 });
    expect(refusalOf(await busy.endpoint.exchange(ORG, busy.refresh(token)))).toEqual(['invalid_grant', 'GRANT_EXPIRED']);
  });

  it.each([
    ['the client was disabled', 'clientEnabled', 'CLIENT_DISABLED'],
    ['the provider was disabled', 'providerUsable', 'PROVIDER_DISABLED'],
    ['the agent is not active or lost the identity', 'agentHolds', 'AGENT_UNAVAILABLE'],
  ] as const)('reloads the standing on every refresh: revokes the grant when %s', async (_, flag, reason) => {
    const w = await authorized();
    w.standing[flag] = false;
    expect(refusalOf(await w.endpoint.exchange(ORG, w.refresh(w.tokens.refreshToken)))).toEqual(['invalid_grant', reason]);
    expect(w.grants.snapshots()[0]).toMatchObject({ revokedReason: reason });
  });

  it.each<[string, Partial<McpTokenRequest>, [string, string]]>([
    ['another client', { clientId: CLAUDE_WEB_CLIENT_ID }, ['invalid_grant', 'CLIENT_MISMATCH']],
    ['no refresh token', { refreshToken: undefined }, ['invalid_request', 'REFRESH_TOKEN_MISSING']],
    ['a malformed one', { refreshToken: 'garbage' }, ['invalid_grant', 'REFRESH_TOKEN_UNKNOWN']],
    ['an unknown one', { refreshToken: `tmr_${'A'.repeat(43)}` }, ['invalid_grant', 'REFRESH_TOKEN_UNKNOWN']],
    ['a scope it was not granted', { scope: 'mcp:conversation' }, ['invalid_scope', 'INVALID_SCOPE']],
    ['mcp:reply, which the grant never had (no silent widening, ADR-0153 §4)', { scope: 'mcp:reply' }, ['invalid_scope', 'INVALID_SCOPE']],
    ['mcp:edit, which the grant never had (no silent widening, ADR-0156 §7)', { scope: 'mcp:edit' }, ['invalid_scope', 'INVALID_SCOPE']],
    ['mcp:note, which the grant never had (no silent widening, ADR-0156 §7)', { scope: 'mcp:note' }, ['invalid_scope', 'INVALID_SCOPE']],
    ['mcp:escalate, which the grant never had (no silent widening, ADR-0156 §7)', { scope: 'mcp:escalate' }, ['invalid_scope', 'INVALID_SCOPE']],
    ['mcp:linear, which the grant never had (no silent widening, ADR-0156 §7)', { scope: 'mcp:linear' }, ['invalid_scope', 'INVALID_SCOPE']],
    ['another resource', { resource: 'https://other.desk.example.com/v1/mcp' }, ['invalid_target', 'RESOURCE_MISMATCH']],
  ])('refuses a refresh with %s, and revokes nothing', async (_, override, refusal) => {
    const w = await authorized();
    expect(refusalOf(await w.endpoint.exchange(ORG, w.refresh(w.tokens.refreshToken, override)))).toEqual(refusal);
    expect(w.grants.snapshots()[0]?.revokedAt).toBeNull();
  });
});

describe('McpTokenEndpoint: revocation (RFC 7009)', () => {
  it('revokes the grant of a refresh token or an access token, and answers the same for an unknown token', async () => {
    for (const which of ['refresh', 'access'] as const) {
      const w = world();
      await w.saveCode();
      const tokens = expectOk(await w.endpoint.exchange(ORG, w.exchange));
      expectOk(await w.endpoint.revoke(ORG, { token: which === 'refresh' ? tokens.refreshToken : tokens.accessToken, clientId: CLAUDE_CODE_CLIENT_ID }));
      expect(w.grants.snapshots()[0]).toMatchObject({ revokedReason: 'REVOKED_BY_CLIENT' });
      expectOk(await w.endpoint.revoke(ORG, { token: 'unknown', clientId: CLAUDE_CODE_CLIENT_ID }));
      expectOk(await w.endpoint.revoke(None, { token: tokens.refreshToken, clientId: CLAUDE_CODE_CLIENT_ID }));
    }
  });

  it('answers the client the same, and says so in the log, when the revocation cannot be kept (every save lost a race)', async () => {
    const grants = new StaleGrants();
    const w = world(grants);
    await w.saveCode();
    const tokens = expectOk(await w.endpoint.exchange(ORG, w.exchange));
    grants.stale = true;
    expectOk(await w.endpoint.revoke(ORG, { token: tokens.refreshToken, clientId: CLAUDE_CODE_CLIENT_ID }));
    const [grant] = w.grants.snapshots();
    expect(grant?.revokedAt).toBeNull();
    expect(w.logger.errors).toEqual([{ event: 'mcp_grant_revocation_gave_up', fields: { grantId: grant?.id, reason: 'REVOKED_BY_CLIENT' } }]);
  });

  it('revokes nothing for a token issued to another client, and needs the token', async () => {
    const w = world();
    await w.saveCode();
    const tokens = expectOk(await w.endpoint.exchange(ORG, w.exchange));
    expectOk(await w.endpoint.revoke(ORG, { token: tokens.refreshToken, clientId: CLAUDE_WEB_CLIENT_ID }));
    expect(w.grants.snapshots()[0]?.revokedAt).toBeNull();
    expect(refusalOf(await w.endpoint.revoke(ORG, { token: undefined, clientId: CLAUDE_CODE_CLIENT_ID }))).toEqual(['invalid_request', 'TOKEN_MISSING']);
  });
});
