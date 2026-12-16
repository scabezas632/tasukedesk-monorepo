import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock, TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import type { AgentActorRef } from '../../../../identity/application/actor-ref.assembler.js';
import { AuthenticationFailedError } from '../../../../identity/domain/identity.errors.js';
import type { LogFields } from '../../../../shared/application/app-logger.js';
import type { RateLimitDecision, RateLimiter } from '../../../../shared/application/rate-limiter.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Err, None, Ok, Some } from '../../../../shared/kernel/result.js';
import type { Option, Result } from '../../../../shared/kernel/result.js';
import { TenantId } from '../../../../shared/kernel/tenant-id.js';
import type { McpAccessTokenVerifier, VerifiedMcpAccessToken } from '../../../application/ports/mcp-access-tokens.js';
import type { McpOrganization } from '../../../application/ports/mcp-authorization.js';
import { McpGrant, McpGrantRevocationReason } from '../../../domain/mcp-grant.js';
import { CLAUDE_WEB_CLIENT_ID } from '../../../domain/mcp-oauth-clients.js';
import { McpOAuthGate, McpOAuthRpcError } from '../mcp-oauth-gate.js';
import type { McpOAuthGateDeps, McpOAuthRequest } from '../mcp-oauth-gate.js';

const TENANT = TenantId('00000000-0000-7000-a000-0000000000a1');
const ORIGIN = 'https://acme.desk.example.com';
const HOST = 'acme.desk.example.com';
const CHALLENGE = `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/v1/mcp", scope="mcp:tickets mcp:conversation mcp:internal-notes mcp:escalation-dialogue mcp:ticket-data mcp:attachments mcp:reply mcp:edit mcp:note mcp:escalate mcp:linear"`; // ADR-0103 §8: one fixed list for every organization
const ADA = '00000000-0000-7000-8000-0000000000ad';
const ADA_ACTOR: AgentActorRef = { type: 'AGENT', tenantId: TENANT, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [] };
const TOKEN = 'a-valid-mcp-access-token';
const CANARY = 'CANARY-TOKEN-NEVER-LOGGED';

class FakeLimiter implements RateLimiter {
  readonly keys: string[] = [];
  decision: RateLimitDecision = { allowed: true, retryAfterSeconds: 0 };
  consume(key: string): Promise<RateLimitDecision> {
    this.keys.push(key);
    return Promise.resolve(this.decision);
  }
  refund(): Promise<void> {
    return Promise.resolve();
  }
}

const body = (message: unknown = { jsonrpc: '2.0', id: 3, method: 'tools/list' }): Buffer => Buffer.from(JSON.stringify(message));

describe('McpOAuthGate (ADR-0103 §3, §4, §8): the OAuth gate of POST /v1/mcp', () => {
  const clock = new FakeClock(TTL_SAFE_EPOCH);
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TENANT, reason: 'test' } });
  let grant: McpGrant;
  let organization: Option<McpOrganization>;
  let verified: Result<VerifiedMcpAccessToken, AuthenticationFailedError>;
  let enabled: boolean;
  let providerUsable: boolean;
  let actor: AgentActorRef | undefined;
  let limiter: FakeLimiter;
  let logs: Array<{ message: string; fields: LogFields }>;
  let verifiedWith: Array<{ token: string; issuer: string; audience: string }>;

  const claimsOf = (overrides: Record<string, unknown> = {}): VerifiedMcpAccessToken => ({
    kid: 'k1',
    subject: ADA,
    claims: { sub: ADA, tid: TENANT, client_id: CLAUDE_WEB_CLIENT_ID, scope: 'mcp:tickets', gid: grant.id, ...overrides },
  });

  beforeEach(() => {
    grant = expectOk(McpGrant.issue({ agentId: ADA, mcpClient: 'claude', clientId: CLAUDE_WEB_CLIENT_ID, provider: 'acme-entra', subject: 'subject-of-ada', scopes: ['mcp:tickets'], tokenHash: '0'.repeat(64) }, ctx()));
    organization = Some({ tenantId: TENANT, origin: ORIGIN });
    verified = Ok(claimsOf());
    enabled = true;
    providerUsable = true;
    actor = ADA_ACTOR;
    limiter = new FakeLimiter();
    logs = [];
    verifiedWith = [];
  });

  const gate = (): McpOAuthGate => {
    const verifier: McpAccessTokenVerifier = {
      verify: (token, expected) => {
        verifiedWith.push({ token, ...expected });
        return Promise.resolve(verified);
      },
    };
    const deps: McpOAuthGateDeps = {
      organizations: {
        originOf: (host) => (host === HOST || host === 'nobody.desk.example.com' ? { origin: `https://${host}` } : undefined),
        ofHost: (host) => Promise.resolve(host === HOST ? organization : None),
      },
      verifier,
      grants: { findById: (id) => Promise.resolve(id === grant.id ? Some(grant) : None) },
      clients: { isEnabled: (client) => Promise.resolve(client === 'claude' && enabled) },
      providerUsable: () => Promise.resolve(providerUsable),
      actorOf: () => Promise.resolve(actor),
      // The content tools of ADR-0104 §5: a call of `get_ticket_conversation` needs one of its two scopes.
      scopesRequiredBy: (text) => (text.includes('get_ticket_conversation') ? ['mcp:conversation', 'mcp:internal-notes'] : text.includes('reply_to_ticket') ? ['mcp:reply'] : []),
      limiter,
      clock,
      logger: {
        info: (message, fields = {}) => logs.push({ message, fields }),
        warn: (message, fields = {}) => logs.push({ message, fields }),
        error: (message, fields = {}) => logs.push({ message, fields }),
      },
    };
    return new McpOAuthGate(deps);
  };

  const request = (overrides: Partial<McpOAuthRequest> = {}): McpOAuthRequest => ({ host: HOST, authorization: `Bearer ${TOKEN}`, rawBody: body(), tooLarge: false, ...overrides });

  const expectUniform401 = (decision: unknown, origin = ORIGIN): void => {
    expect(decision).toEqual({
      kind: 'refused',
      status: 401,
      id: null,
      error: { code: McpOAuthRpcError.UNAUTHORIZED, message: 'Unauthorized' },
      headers: { 'WWW-Authenticate': CHALLENGE.replace(ORIGIN, origin) },
    });
  };

  it('admits a valid token, verified with the issuer and the audience of the organization, as the agent loaded from Tasuke', async () => {
    const decision = await gate().admit(request());
    expect(decision).toEqual({ kind: 'admitted', text: body().toString('utf8'), ctx: { actor: { ...ADA_ACTOR, viaMcpClient: 'claude' }, client: 'claude', panelUrl: ORIGIN, scopes: ['mcp:tickets'] } });
    expect(verifiedWith).toEqual([{ token: TOKEN, issuer: ORIGIN, audience: `${ORIGIN}/v1/mcp` }]);
    expect(limiter.keys).toEqual([`mcp-oauth:${TENANT}:${ADA}`]);
  });

  it("marks the agent with the client of the stored grant, never with anything the token or the call carries (ADR-0156 §11, golden rules 9 and 10)", async () => {
    verified = Ok(claimsOf({ viaMcpClient: 'cursor', via: 'cursor', mcp_client: 'cursor' }));
    const decision = await gate().admit(request({ rawBody: body({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { viaMcpClient: 'cursor' } } }) }));
    expect(decision).toMatchObject({ kind: 'admitted', ctx: { actor: { agentId: ADA, viaMcpClient: 'claude' } } });
  });

  it('does not mutate the actor Tasuke loaded: the next call of the same agent starts from it again', async () => {
    await gate().admit(request());
    expect(ADA_ACTOR).not.toHaveProperty('viaMcpClient');
  });

  it('answers a host that can be no organization as an unknown route', async () => {
    expect(await gate().admit(request({ host: 'evil.example.com' }))).toEqual({ kind: 'unknown-host' });
  });

  it.each<[string, () => void, Partial<McpOAuthRequest>]>([
    ['no Authorization header', () => undefined, { authorization: undefined }],
    ['another scheme', () => undefined, { authorization: `Basic ${TOKEN}` }],
    ['an empty bearer', () => undefined, { authorization: 'Bearer ' }],
    ['a token that does not verify (panel, bridge or customer audience, another issuer, expired)', () => (verified = Err(new AuthenticationFailedError('INVALID_TOKEN'))), {}],
    ['a token of another organization', () => (verified = Ok(claimsOf({ tid: '00000000-0000-7000-a000-0000000000b2' }))), {}],
    ['a token without a grant id', () => (verified = Ok(claimsOf({ gid: undefined }))), {}],
    ['a grant id that is not an id', () => (verified = Ok(claimsOf({ gid: 'not-a-uuid' }))), {}],
    ['a grant that does not exist', () => (verified = Ok(claimsOf({ gid: '00000000-0000-7000-8000-00000000dead' }))), {}],
    ['a grant of another agent', () => (verified = Ok({ ...claimsOf(), subject: '00000000-0000-7000-8000-0000000000b0' })), {}],
    ['a grant of another client id', () => (verified = Ok(claimsOf({ client_id: 'https://claude.ai/oauth/claude-code-client-metadata' }))), {}],
    ['a revoked grant', () => grant.revoke(McpGrantRevocationReason.REVOKED_BY_CLIENT, ctx()), {}],
    ['a client the organization disabled', () => (enabled = false), {}],
    ['a provider that was disabled', () => (providerUsable = false), {}],
    ['an agent that is no longer active', () => (actor = undefined), {}],
  ])('answers the uniform 401 with the protected resource metadata for %s', async (_, arrange, overrides) => {
    arrange();
    expectUniform401(await gate().admit(request(overrides)));
    expect(limiter.keys).toEqual([]);
  });

  it('answers the same 401 for a well-formed subdomain that is no organization\'s, naming its own address', async () => {
    expectUniform401(await gate().admit(request({ host: 'nobody.desk.example.com' })), 'https://nobody.desk.example.com');
  });

  it('answers the same 401 for an expired grant', async () => {
    clock.advance({ minutes: 91 * 24 * 60 }); // the next test issues its grant at the new time
    expectUniform401(await gate().admit(request()));
  });

  it('answers 403 insufficient_scope with the scope it needs when the token lacks mcp:tickets', async () => {
    verified = Ok(claimsOf({ scope: 'mcp:other' }));
    expect(await gate().admit(request())).toEqual({
      kind: 'refused',
      status: 403,
      id: null,
      error: { code: McpOAuthRpcError.FORBIDDEN, message: 'Insufficient scope' },
      headers: { 'WWW-Authenticate': `Bearer error="insufficient_scope", scope="mcp:tickets", resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/v1/mcp"` },
    });
  });

  describe('the content scopes of a tool (ADR-0104 §5, ADR-0103 §3)', () => {
    const conversationCall = (): Buffer => Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'get_ticket_conversation', arguments: { number: 'IBU-1' } } }));

    it('answers 403 insufficient_scope naming both scopes of the conversation when the token has neither, and logs the refusal by its code', async () => {
      expect(await gate().admit(request({ rawBody: conversationCall() }))).toEqual({
        kind: 'refused',
        status: 403,
        id: null,
        error: { code: McpOAuthRpcError.FORBIDDEN, message: 'Insufficient scope' },
        headers: { 'WWW-Authenticate': `Bearer error="insufficient_scope", scope="mcp:conversation mcp:internal-notes", resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/v1/mcp"` },
      });
      expect(logs.at(-1)).toEqual({ message: 'mcp_oauth_refused', fields: expect.objectContaining({ code: 'INSUFFICIENT_SCOPE', actorId: ADA }) as unknown });
    });

    it.each([['mcp:tickets mcp:conversation'], ['mcp:tickets mcp:internal-notes']])('admits the call with %s, handing the scopes on to the tools', async (scope) => {
      verified = Ok(claimsOf({ scope }));
      const decision = await gate().admit(request({ rawBody: conversationCall() }));
      expect(decision).toMatchObject({ kind: 'admitted', ctx: { scopes: scope.split(' ') } });
    });

    it('answers 403 insufficient_scope naming mcp:reply for an action tool when the token lacks it, and admits it with it (ADR-0153 §4)', async () => {
      const replyCall = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'reply_to_ticket', arguments: { ticket: 'IBU-1', body: 'Hello' } } }));
      expect(await gate().admit(request({ rawBody: replyCall }))).toMatchObject({
        kind: 'refused',
        status: 403,
        headers: { 'WWW-Authenticate': `Bearer error="insufficient_scope", scope="mcp:reply", resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/v1/mcp"` },
      });
      verified = Ok(claimsOf({ scope: 'mcp:tickets mcp:reply' }));
      expect(await gate().admit(request({ rawBody: replyCall }))).toMatchObject({ kind: 'admitted', ctx: { scopes: ['mcp:tickets', 'mcp:reply'] } });
    });

    it('asks no content scope of any other message, tools/list included', async () => {
      expect((await gate().admit(request())).kind).toBe('admitted');
    });
  });

  it('limits per agent: 429 with Retry-After, before the body is read', async () => {
    limiter.decision = { allowed: false, retryAfterSeconds: 17 };
    expect(await gate().admit(request({ rawBody: undefined, tooLarge: true }))).toEqual({
      kind: 'refused',
      status: 429,
      id: null,
      error: { code: McpOAuthRpcError.TOO_MANY_REQUESTS, message: 'Too many requests' },
      headers: { 'Retry-After': '17' },
    });
  });

  it('refuses a body over the limit with 413 once the caller is authenticated', async () => {
    expect(await gate().admit(request({ rawBody: undefined, tooLarge: true }))).toEqual({
      kind: 'refused',
      status: 413,
      id: null,
      error: { code: McpOAuthRpcError.INVALID_REQUEST, message: 'Request too large' },
      headers: {},
    });
  });

  it('authenticates a request without a body (GET, DELETE) the same way', async () => {
    expect((await gate().authenticate(request({ rawBody: undefined }))).kind).toBe('authenticated');
    expectUniform401(await gate().authenticate(request({ authorization: undefined })));
  });

  it('logs a refusal by its code and ids only, never the token', async () => {
    verified = Err(new AuthenticationFailedError('INVALID_TOKEN'));
    await gate().admit(request({ authorization: `Bearer ${CANARY}` }));
    enabled = false;
    verified = Ok(claimsOf());
    await gate().admit(request({ authorization: `Bearer ${CANARY}` }));
    expect(logs.map(({ message, fields }) => [message, fields['code']])).toEqual([
      ['mcp_oauth_refused', 'TOKEN_INVALID'],
      ['mcp_oauth_refused', 'CLIENT_DISABLED'],
    ]);
    expect(logs[0]?.fields).toMatchObject({ reason: 'INVALID_TOKEN', tenantId: TENANT });
    expect(logs[1]?.fields).toMatchObject({ client: 'claude', clientId: CLAUDE_WEB_CLIENT_ID, actorId: ADA, tenantId: TENANT });
    expect(JSON.stringify(logs)).not.toContain(CANARY);
  });
});
