import { randomBytes } from 'node:crypto';
import { Body, Controller, Get, Header, HttpCode, Inject, Logger, NotFoundException, Param, Post, Query, Req, Res, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiExcludeController, ApiHeader } from '@nestjs/swagger';
import {
  bindMcpBridgeSignInRequestSchema,
  bindMcpSignInRequestSchema,
  MCP_AUTHORIZATION_BROWSER_COOKIE,
  MCP_AUTHORIZATION_BROWSER_HEADER,
  MCP_AUTHORIZATION_PANEL_PATHS,
  MCP_OAUTH_SCOPES,
  mcpAuthorizationBrowserCookieOf,
  mcpConsentDecisionRequestSchema,
  mcpConsentDecisionSchema,
  mcpConsentDenialRequestSchema,
  mcpConsentSchema,
  mcpSignInBoundSchema,
  mcpTransactionPathSchema,
  oidcAuthorizationSchema,
  startMcpSignInRequestSchema,
} from '@tasuke/contracts';
import type {
  BindMcpBridgeSignInRequest,
  BindMcpSignInRequest,
  McpConsent,
  McpConsentDecision,
  McpConsentDecisionRequest,
  McpConsentDenialRequest,
  McpSignInBound,
  McpTransactionPath,
  OAuthAuthorizationServerMetadata,
  OAuthProtectedResourceMetadata,
  OidcAuthorization,
  StartMcpSignInRequest,
} from '@tasuke/contracts';
import { RateLimitedError } from '../../../identity/domain/identity.errors.js';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ApiRateLimited } from '../../../shared/infrastructure/http/openapi/api-rate-limited.decorator.js';
import { addressGroupOf } from '../../../identity/infrastructure/http/client-address.js';
import { tenancyConfig, TenancyMode } from '../../../shared/infrastructure/tenancy/tenancy.config.js';
import type { TenancyConfig } from '../../../shared/infrastructure/tenancy/tenancy.config.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';
import { MCP_AUTHORIZATION_TRANSACTION_TTL_SECONDS, McpAuthorization } from '../../application/mcp-authorization.js';
import type { McpAuthorizationRequest } from '../../application/mcp-authorization.js';
import { McpAuthorizationFailedError } from '../../domain/mcp-authorization.errors.js';
import { mcpResourceOf } from '../../application/ports/mcp-authorization.js';
import { HostMcpOrganizations } from './host-mcp-organizations.js';
import { MCP_OAUTH_ADDRESS_RATE_LIMITER, MCP_OAUTH_METADATA_RATE_LIMITER } from '../../mcp.tokens.js';

interface HostRequest {
  readonly ip?: string;
  readonly host?: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

/** The host a request names: Express's `host` (which honors `X-Forwarded-Host` only from the trusted proxies, `TRUSTED_PROXIES`), else the header. Only picks a slug. */
/** What a redirect needs of Express's response. */
interface Response {
  setHeader(name: string, value: string): unknown;
  redirect(status: number, url: string): void;
}

const hostOf = (request: HostRequest): string | undefined => request.host ?? (typeof request.headers['host'] === 'string' ? request.headers['host'] : undefined);

const single = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** The browser binding the panel BFF forwards from the cookie of the browser it serves (one value; anything else is no binding). */
const browserOf = (request: HostRequest): string | undefined => single(request.headers[MCP_AUTHORIZATION_BROWSER_HEADER]);

/**
 * RFC 8414 metadata of the organization's authorization server (ADR-0103 §4), at the ROOT: the issuer is the origin with no path, so the metadata are where any
 * client looks for them (§8 sends `/.well-known/oauth-authorization-server` to the API). Built from the configuration and the host's slug, never by copying the
 * `Host` header, and the same for a well-formed subdomain whether an organization holds it or not (§8). Out of the OpenAPI document: OAuth clients read it, not
 * the SDK. Limited per address only (§8), with the metadata's own budget (decided 2026-11-08: hosted claude.ai reads every organization's from one range).
 */
@ApiExcludeController()
@Controller({ path: '.well-known', version: VERSION_NEUTRAL })
export class OAuthMetadataController {
  constructor(
    private readonly organizations: HostMcpOrganizations,
    @Inject(MCP_OAUTH_METADATA_RATE_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  @Get('oauth-authorization-server')
  @Header('Cache-Control', 'public, max-age=300')
  async metadata(@Req() request: HostRequest): Promise<OAuthAuthorizationServerMetadata> {
    const origin = await this.originWithinBudget(request);
    return {
      issuer: origin,
      authorization_endpoint: `${origin}/v1/oauth/authorize`,
      token_endpoint: `${origin}/v1/oauth/token`,
      revocation_endpoint: `${origin}/v1/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [...MCP_OAUTH_SCOPES],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    };
  }

  /**
   * RFC 9728 Protected Resource Metadata of the MCP resource (ADR-0103 §4, slice 3c), at the path the resource inserts (`/v1/mcp`): Claude reads it from the
   * `resource_metadata` of the gate's 401 and uses the first authorization server. `resource` is exactly the URL the agent types. The same answer whether an
   * organization holds the subdomain or not (§8), within the metadata's budget (one budget for both documents).
   */
  @Get('oauth-protected-resource/v1/mcp')
  @Header('Cache-Control', 'public, max-age=300')
  async protectedResource(@Req() request: HostRequest): Promise<OAuthProtectedResourceMetadata> {
    const origin = await this.originWithinBudget(request);
    return { resource: mcpResourceOf(origin), authorization_servers: [origin], scopes_supported: [...MCP_OAUTH_SCOPES], bearer_methods_supported: ['header'], resource_name: 'Tasuke Desk' };
  }

  /** The address's budget first, then the origin the host would be an organization's: a host that can be no organization's is the plain 404 of an unknown route. */
  private async originWithinBudget(request: HostRequest): Promise<string> {
    const budget = await this.limiter.consume(`metadata:${addressGroupOf(request.ip)}`);
    if (!budget.allowed) throw new DomainProblemException(new RateLimitedError(budget.retryAfterSeconds), { 'Retry-After': String(budget.retryAfterSeconds) });
    const named = this.organizations.originOf(hostOf(request));
    if (named === undefined) throw new NotFoundException();
    return named.origin;
  }
}

/**
 * ADR-0103 §2 step 1: `GET /v1/oauth/authorize`. The browser is sent to the panel's consent page with the transaction's reference, or, on ANY failure, to the
 * panel's one generic error page with an opaque reference that the log carries next to the reason (§8: nothing tells which check failed, nor whether the
 * organization exists). Both are relative redirects: the panel shares the organization's address with `/v1` (§8), so the `Host` header is never copied. Limited
 * per address only (§8: Claude's traffic shares one range of addresses).
 */
@ApiExcludeController()
@Controller({ path: 'oauth', version: '1' })
export class OAuthAuthorizeController {
  private readonly logger = new Logger('McpOAuth');

  constructor(
    private readonly authorization: McpAuthorization,
    private readonly organizations: HostMcpOrganizations,
    @Inject(MCP_OAUTH_ADDRESS_RATE_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  @Get('authorize')
  async authorize(@Query() query: Readonly<Record<string, unknown>>, @Req() request: HostRequest, @Res() response: Response): Promise<void> {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    const budget = await this.limiter.consume(`authorize:${addressGroupOf(request.ip)}`);
    if (!budget.allowed) return this.toGenericError(response, 'RATE_LIMITED', single(query['client_id']));
    const params: McpAuthorizationRequest = {
      responseType: single(query['response_type']),
      clientId: single(query['client_id']),
      redirectUri: single(query['redirect_uri']),
      codeChallenge: single(query['code_challenge']),
      codeChallengeMethod: single(query['code_challenge_method']),
      resource: single(query['resource']),
      scope: single(query['scope']),
      state: single(query['state']),
    };
    const started = await this.authorization.start(await this.organizations.ofHost(hostOf(request)), params);
    if (started.isErr()) return this.toGenericError(response, started.unwrapErr().reason, params.clientId);
    const { transaction, browserBinding } = started.unwrap();
    // The browser binding: only this browser can carry the transaction on (the panel BFF forwards the cookie's value). `__Host-`: Secure, no Domain, Path=/.
    // One cookie per transaction, so another authorization started in the same browser never overwrites it.
    response.setHeader(
      'Set-Cookie',
      `${mcpAuthorizationBrowserCookieOf(transaction)}=${browserBinding}; Max-Age=${MCP_AUTHORIZATION_TRANSACTION_TTL_SECONDS}; Path=/; Secure; HttpOnly; SameSite=Lax`,
    );
    response.redirect(302, `${MCP_AUTHORIZATION_PANEL_PATHS.consent}?${new URLSearchParams({ transaction }).toString()}`);
  }

  /** ADR-0103 §8, §10: one generic error; the log keeps the reason, the client id (a configuration value or what the caller typed, never a secret) and the reference. */
  private toGenericError(response: Response, reason: string, clientId: string | undefined): void {
    const reference = randomBytes(9).toString('base64url');
    this.logger.warn(`mcp_authorization_failed reason=${reason} reference=${reference}${clientId === undefined ? '' : ` client=${JSON.stringify(clientId.slice(0, 120))}`}`);
    response.redirect(302, `${MCP_AUTHORIZATION_PANEL_PATHS.error}?${new URLSearchParams({ reference }).toString()}`);
  }
}

/**
 * ADR-0103 §2 steps 2-5 and §7: the API the panel's consent screens use (T3b-2). Servers only (the panel BFF). The transaction names its organization, so no
 * route names one. Every refusal is the one Problem `MCP_AUTHORIZATION_FAILED` (400), its reason only in the log, except a sign-in's rate limit (429).
 * Problem Details here: the panel reads them; only the OAuth endpoints answer RFC 6749 errors.
 */
@ApiHeader({
  name: MCP_AUTHORIZATION_BROWSER_HEADER,
  required: true,
  description: `The value of the binding cookie of this transaction (${MCP_AUTHORIZATION_BROWSER_COOKIE}-<the first 12 characters of the reference>) that /v1/oauth/authorize set on the browser that started the authorization; the panel BFF forwards it. Without it, or with another one, the transaction is unknown.`,
})
@Controller({ path: 'oauth/transactions', version: '1' })
export class McpAuthorizationTransactionsController {
  private readonly logger = new Logger('McpOAuth');

  constructor(
    private readonly authorization: McpAuthorization,
    @Inject(tenancyConfig.KEY) private readonly tenancy: TenancyConfig,
  ) {}

  @Get(':transaction')
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpConsentSchema, { description: 'What the consent screen shows: the client, the host it returns to, the organization, the agent once signed in, and the scopes' })
  @ApiProblems(400, 422, 500)
  async consent(@Param({ schema: mcpTransactionPathSchema }) path: McpTransactionPath, @Req() request: HostRequest): Promise<McpConsent> {
    const view = this.orFailure(await this.authorization.consent(path.transaction, browserOf(request)), 'consent');
    return { ...view, scopes: [...view.scopes], expiresAt: view.expiresAt.toISOString() };
  }

  @Post(':transaction/sign-in')
  @Header('Cache-Control', 'no-store')
  @ApiOk(oidcAuthorizationSchema, { status: 201, description: 'Where to send the browser: the provider, for a sign-in with the purpose MCP_AUTHORIZATION that returns to the panel callback' })
  @ApiProblems(400, 422, 500)
  @ApiRateLimited()
  async startSignIn(
    @Param({ schema: mcpTransactionPathSchema }) path: McpTransactionPath,
    @Body({ schema: startMcpSignInRequestSchema }) body: StartMcpSignInRequest,
    @Req() request: HostRequest,
  ): Promise<OidcAuthorization> {
    const hosted = this.tenancy.mode === TenancyMode.HOSTED;
    const started = this.orFailure(
      await this.authorization.startSignIn({
        reference: path.transaction,
        browser: browserOf(request),
        provider: body.provider,
        redirectUri: body.redirectUri,
        // F82: in hosted mode only the organization's own panel may receive the browser back; its origin is the transaction's issuer.
        ...(hosted && { redirectOrigin: (issuer: string) => issuer }),
        ...(body.selectAccount === true && { selectAccount: true }),
      }),
      'sign_in_start',
    );
    return { authorizationUrl: started.authorizationUrl, expiresAt: started.expiresAt.toISOString() };
  }

  @Post(':transaction/identity')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpSignInBoundSchema, { description: 'The identity is bound; the CSRF token of the consent, shown once' })
  @ApiProblems(400, 422, 500)
  @ApiRateLimited()
  async bindSignIn(
    @Param({ schema: mcpTransactionPathSchema }) path: McpTransactionPath,
    @Body({ schema: bindMcpSignInRequestSchema }) body: BindMcpSignInRequest,
    @Req() request: HostRequest,
  ): Promise<McpSignInBound> {
    return this.orFailure(await this.authorization.bindSignIn({ reference: path.transaction, browser: browserOf(request), state: body.state, code: body.code }), 'sign_in');
  }

  @Post(':transaction/bridge-identity')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpSignInBoundSchema, { description: 'The identity the product-users bridge signed in is bound; the CSRF token of the consent, shown once' })
  @ApiProblems(400, 422, 500)
  @ApiRateLimited()
  async bindBridgeSignIn(
    @Param({ schema: mcpTransactionPathSchema }) path: McpTransactionPath,
    @Body({ schema: bindMcpBridgeSignInRequestSchema }) body: BindMcpBridgeSignInRequest,
    @Req() request: HostRequest,
  ): Promise<McpSignInBound> {
    return this.orFailure(await this.authorization.bindBridgeSignIn({ reference: path.transaction, browser: browserOf(request), token: body.token }), 'bridge_sign_in');
  }

  @Post(':transaction/approval')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpConsentDecisionSchema, { description: 'Where to send the browser: the AI client, with the code, the state and the issuer' })
  @ApiProblems(400, 422, 500)
  async approve(
    @Param({ schema: mcpTransactionPathSchema }) path: McpTransactionPath,
    @Body({ schema: mcpConsentDecisionRequestSchema }) body: McpConsentDecisionRequest,
    @Req() request: HostRequest,
  ): Promise<McpConsentDecision> {
    return this.decided(await this.authorization.decide({ reference: path.transaction, browser: browserOf(request), csrfToken: body.csrfToken, approve: true }), 'approval');
  }

  @Post(':transaction/denial')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpConsentDecisionSchema, { description: 'Where to send the browser: the AI client, with error=access_denied. Before signing in it cancels (no CSRF token yet); after, the CSRF token is required' })
  @ApiProblems(400, 422, 500)
  async deny(
    @Param({ schema: mcpTransactionPathSchema }) path: McpTransactionPath,
    @Body({ schema: mcpConsentDenialRequestSchema }) body: McpConsentDenialRequest,
    @Req() request: HostRequest,
  ): Promise<McpConsentDecision> {
    return this.decided(await this.authorization.decide({ reference: path.transaction, browser: browserOf(request), csrfToken: body.csrfToken, approve: false }), 'denial');
  }

  /** A decision: the browser goes back to the client; an approval that could not be honoured goes back with `access_denied`, its reason only in the log. */
  private decided(result: Result<{ readonly redirectTo: string; readonly refusal?: string }, DomainError>, step: string): McpConsentDecision {
    const { redirectTo, refusal } = this.orFailure(result, step);
    if (refusal !== undefined) this.logger.warn(`mcp_authorization_failed step=${step} reason=${refusal}`);
    return { redirectTo };
  }

  /** Logs the reason of a refusal (never the reference, the state, the code or the CSRF token) and raises it; a rate limit is a 429 with `Retry-After`. */
  private orFailure<T>(result: Result<T, DomainError>, step: string): T {
    if (result.isErr()) {
      const error = result.unwrapErr();
      if (error instanceof RateLimitedError) {
        this.logger.warn(`mcp_authorization_rate_limited step=${step}`);
        throw new DomainProblemException(error, { 'Retry-After': String(error.retryAfterSeconds) });
      }
      if (error instanceof McpAuthorizationFailedError) this.logger.warn(`mcp_authorization_failed step=${step} reason=${error.reason}`);
    }
    return orProblem(result);
  }
}
