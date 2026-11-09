import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { RateLimitedError } from '../../../../identity/domain/identity.errors.js';
import { Err, Some } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { McpTokenEndpoint, McpTokenError } from '../../../application/mcp-token-endpoint.js';
import { McpTokenRefusedError, McpTokenServerError } from '../../../domain/mcp-token.errors.js';
import type { HostMcpOrganizations } from '../host-mcp-organizations.js';
import { OAuthHttpException } from '../oauth-error.filter.js';
import { OAuthTokenController } from '../oauth-token.controller.js';

const FORM = 'application/x-www-form-urlencoded';
const body = { grant_type: 'refresh_token', client_id: 'https://claude.ai/oauth/claude-code-client-metadata', refresh_token: 'tmr_x' };

/** The controller over an endpoint that answers `outcome` to every exchange and revocation. */
const controllerAnswering = (outcome: Result<never, McpTokenError>) => {
  const endpoint = { exchange: () => Promise.resolve(outcome), revoke: () => Promise.resolve(outcome) } as unknown as McpTokenEndpoint;
  const organizations = { ofHost: () => Promise.resolve(Some({ tenantId: TEST_TENANT_ID, origin: 'https://acme.desk.example.com' })) } as unknown as HostMcpOrganizations;
  return new OAuthTokenController(endpoint, organizations);
};

const response = () => {
  const headers: Record<string, string> = {};
  return { headers, setHeader: (name: string, value: string) => (headers[name] = value) };
};

/** What the token route threw: the status, the RFC 6749 body and the headers the OAuth filter writes. */
async function refusalOf(outcome: Result<never, McpTokenError>, headers: Record<string, string> = {}): Promise<OAuthHttpException> {
  try {
    await controllerAnswering(outcome).token(body, FORM, { host: 'acme.desk.example.com', headers }, response());
  } catch (error) {
    if (error instanceof OAuthHttpException) return error;
    throw error;
  }
  throw new Error('the route answered a token');
}

describe('OAuthTokenController (ADR-0103 §4, RFC 6749 §5.2, RFC 6585)', () => {
  it('answers a rate-limited exchange 429 temporarily_unavailable with the Retry-After the limiter gave', async () => {
    const refusal = await refusalOf(Err(new RateLimitedError(17)));
    expect([refusal.status, refusal.body, refusal.headers]).toEqual([429, { error: 'temporarily_unavailable' }, { 'Retry-After': '17' }]);
  });

  it('tells a client that tried HTTP authentication the scheme on invalid_client (401 with WWW-Authenticate)', async () => {
    const refusal = await refusalOf(Err(new McpTokenRefusedError('invalid_client', 'UNKNOWN_CLIENT')), { authorization: 'Basic Zm9vOmJhcg==' });
    expect([refusal.status, refusal.body, refusal.headers]).toEqual([401, { error: 'invalid_client' }, { 'WWW-Authenticate': 'Basic realm="tasuke-mcp"' }]);
  });

  it('answers invalid_client 401 without a challenge to a client that sent no Authorization header', async () => {
    const refusal = await refusalOf(Err(new McpTokenRefusedError('invalid_client', 'UNKNOWN_CLIENT')));
    expect([refusal.status, refusal.headers]).toEqual([401, {}]);
  });

  it.each([
    ['invalid_grant', 400],
    ['invalid_request', 400],
    ['invalid_scope', 400],
    ['invalid_target', 400],
    ['unsupported_grant_type', 400],
  ] as const)('answers %s with %i and nothing but the error', async (error, status) => {
    const refusal = await refusalOf(Err(new McpTokenRefusedError(error, 'REASON_FOR_THE_LOG')));
    expect([refusal.status, refusal.body, refusal.headers]).toEqual([status, { error }, {}]);
  });

  it('answers a fault of the server 500 server_error, never the 400 of a refusal, and never its reason', async () => {
    const refusal = await refusalOf(Err(new McpTokenServerError('SIGNING_UNAVAILABLE')));
    expect([refusal.status, refusal.body, refusal.headers]).toEqual([500, { error: 'server_error' }, {}]);
  });

  it('answers the revocation route the same way', async () => {
    await expect(controllerAnswering(Err(new McpTokenRefusedError('invalid_request', 'TOKEN_MISSING'))).revoke({ token: 'x' }, FORM, { headers: {} }, response())).rejects.toMatchObject({
      status: 400,
      body: { error: 'invalid_request' },
    });
  });
});
