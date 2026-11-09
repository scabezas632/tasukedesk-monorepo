import { Body, Controller, Headers, HttpCode, Logger, Post, Req, Res, UseFilters } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import type { Result } from '../../../shared/kernel/result.js';
import { McpTokenEndpoint } from '../../application/mcp-token-endpoint.js';
import type { McpTokenError, McpTokenRequest } from '../../application/mcp-token-endpoint.js';
import { McpTokenServerError } from '../../domain/mcp-token.errors.js';
import type { McpTokenRefusedError } from '../../domain/mcp-token.errors.js';
import { HostMcpOrganizations } from './host-mcp-organizations.js';
import { OAuthErrorFilter, OAuthHttpException } from './oauth-error.filter.js';

interface HostRequest {
  readonly host?: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

interface NoStoreResponse {
  setHeader(name: string, value: string): unknown;
}

const hostOf = (request: HostRequest): string | undefined => request.host ?? (typeof request.headers['host'] === 'string' ? request.headers['host'] : undefined);

/** The status of each RFC 6749 error. `invalid_client` is 401 (§5.2); a client that tried HTTP authentication is told the scheme. */
const STATUS_OF: Readonly<Record<McpTokenRefusedError['error'], number>> = {
  invalid_request: 400,
  invalid_client: 401,
  invalid_grant: 400,
  unsupported_grant_type: 400,
  invalid_scope: 400,
  invalid_target: 400,
};

/** RFC 6749 §3.2: parameters sent without a value are treated as omitted, and a parameter MUST NOT be included more than once. */
function formOf(body: unknown): Readonly<Record<string, string | undefined>> | 'REPEATED' {
  if (typeof body !== 'object' || body === null) return {};
  const form: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(body as Record<string, unknown>)) {
    if (typeof value !== 'string') return 'REPEATED'; // an array (repeated) or a nested object (`a[b]=c`)
    form[name] = value === '' ? undefined : value;
  }
  return form;
}

const isForm = (contentType: string | undefined): boolean => (contentType ?? '').split(';')[0]?.trim().toLowerCase() === 'application/x-www-form-urlencoded';

/**
 * ADR-0103 §4: `POST /v1/oauth/token` and `POST /v1/oauth/revoke` (RFC 6749, RFC 7009), form-urlencoded, public clients (`token_endpoint_auth_methods_supported:
 * ["none"]`). Errors are RFC 6749 JSON bodies through the controller-scoped `OAuthErrorFilter`, never Problem Details; every answer is `no-store`. Out of the
 * OpenAPI document: OAuth clients call these, not the SDK. The log carries the grant type, the error, the reason and the client id, never a code, a verifier
 * or a token (§10).
 */
@ApiExcludeController()
@UseFilters(OAuthErrorFilter)
@Controller({ path: 'oauth', version: '1' })
export class OAuthTokenController {
  private readonly logger = new Logger('McpOAuth');

  constructor(
    private readonly endpoint: McpTokenEndpoint,
    private readonly organizations: HostMcpOrganizations,
  ) {}

  @Post('token')
  @HttpCode(200)
  async token(@Body() body: unknown, @Headers('content-type') contentType: string | undefined, @Req() request: HostRequest, @Res({ passthrough: true }) response: NoStoreResponse): Promise<Record<string, unknown>> {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Pragma', 'no-cache');
    const form = this.formOrRefusal(body, contentType, 'token');
    const params: McpTokenRequest = {
      grantType: form['grant_type'],
      clientId: form['client_id'],
      code: form['code'],
      codeVerifier: form['code_verifier'],
      redirectUri: form['redirect_uri'],
      resource: form['resource'],
      refreshToken: form['refresh_token'],
      scope: form['scope'],
    };
    const tokens = this.orRefusal(await this.endpoint.exchange(await this.organizations.ofHost(hostOf(request)), params), `token grant_type=${params.grantType ?? 'none'}`, params.clientId, request);
    return { access_token: tokens.accessToken, token_type: 'Bearer', expires_in: tokens.expiresIn, refresh_token: tokens.refreshToken, scope: tokens.scope };
  }

  @Post('revoke')
  @HttpCode(200)
  async revoke(@Body() body: unknown, @Headers('content-type') contentType: string | undefined, @Req() request: HostRequest, @Res({ passthrough: true }) response: NoStoreResponse): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Pragma', 'no-cache');
    const form = this.formOrRefusal(body, contentType, 'revoke');
    this.orRefusal(await this.endpoint.revoke(await this.organizations.ofHost(hostOf(request)), { token: form['token'], clientId: form['client_id'] }), 'revoke', form['client_id'], request);
  }

  private formOrRefusal(body: unknown, contentType: string | undefined, step: string): Readonly<Record<string, string | undefined>> {
    const form = isForm(contentType) ? formOf(body) : 'NOT_A_FORM';
    if (typeof form === 'string') {
      this.logger.warn(`mcp_token_refused step=${step} error=invalid_request reason=${form === 'REPEATED' ? 'PARAMETER_REPEATED' : 'NOT_A_FORM'}`);
      throw new OAuthHttpException(400, { error: 'invalid_request' });
    }
    return form;
  }

  private orRefusal<T>(result: Result<T, McpTokenError | McpTokenRefusedError>, step: string, clientId: string | undefined, request: HostRequest): T {
    if (result.isOk()) return result.unwrap();
    const error = result.unwrapErr();
    const client = clientId === undefined ? '' : ` client=${JSON.stringify(clientId.slice(0, 120))}`;
    if (error instanceof RateLimitedError) {
      this.logger.warn(`mcp_token_rate_limited step=${step}${client}`);
      throw new OAuthHttpException(429, { error: 'temporarily_unavailable' }, { 'Retry-After': String(error.retryAfterSeconds) });
    }
    if (error instanceof McpTokenServerError) {
      // RFC 6749 §5.2 `server_error`: the server failed, not the request; the reason is a constant of the use case.
      this.logger.error(`mcp_token_failed step=${step} error=server_error reason=${error.reason}${client}`);
      throw new OAuthHttpException(500, { error: 'server_error' });
    }
    this.logger.warn(`mcp_token_refused step=${step} error=${error.error} reason=${error.reason}${client}`);
    // RFC 6749 §5.2: a client that tried to authenticate with the Authorization header gets 401 with the scheme it used; this server supports none.
    const headers: Record<string, string> = error.error === 'invalid_client' && request.headers['authorization'] !== undefined ? { 'WWW-Authenticate': 'Basic realm="tasuke-mcp"' } : {};
    throw new OAuthHttpException(STATUS_OF[error.error], { error: error.error }, headers);
  }
}
