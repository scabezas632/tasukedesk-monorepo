import { randomBytes } from 'node:crypto';
import { Body, Controller, Get, Header, HttpCode, Inject, Logger, NotFoundException, Param, Post, Query, Req, Res, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import {
  bindMcpSignInRequestSchema,
  MCP_AUTHORIZATION_PANEL_PATHS,
  MCP_OAUTH_SCOPES,
  mcpConsentDecisionRequestSchema,
  mcpConsentDecisionSchema,
  mcpConsentSchema,
  mcpSignInBoundSchema,
  mcpTransactionPathSchema,
  oidcAuthorizationSchema,
  startMcpSignInRequestSchema,
} from '@tasuke/contracts';
import type {
  BindMcpSignInRequest,
  McpConsent,
  McpConsentDecision,
  McpConsentDecisionRequest,
  McpSignInBound,
  McpTransactionPath,
  OAuthAuthorizationServerMetadata,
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
import { McpAuthorization } from '../../application/mcp-authorization.js';
import type { McpAuthorizationRequest } from '../../application/mcp-authorization.js';
import { McpAuthorizationFailedError } from '../../domain/mcp-authorization.errors.js';
import { HostMcpOrganizations } from './host-mcp-organizations.js';
import { MCP_OAUTH_ADDRESS_RATE_LIMITER } from '../../mcp.tokens.js';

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

/**
 * RFC 8414 metadata of the organization's authorization server (ADR-0103 §4), at the ROOT: the issuer is the origin with no path, so the metadata are where any
 * client looks for them (§8 sends `/.well-known/oauth-authorization-server` to the API). Built from the configuration and the host's slug, never by copying the
 * `Host` header, and the same for a well-formed subdomain whether an organization holds it or not (§8). Out of the OpenAPI document: OAuth clients read it, not
 * the SDK. Limited per address only (§8).
 */
@ApiExcludeController()
@Controller({ path: '.well-known', version: VERSION_NEUTRAL })
export class OAuthMetadataController {
  constructor(
    private readonly organizations: HostMcpOrganizations,
    @Inject(MCP_OAUTH_ADDRESS_RATE_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  @Get('oauth-authorization-server')
  @Header('Cache-Control', 'public, max-age=300')
  async metadata(@Req() request: HostRequest): Promise<OAuthAuthorizationServerMetadata> {
    const budget = await this.limiter.consume(`metadata:${addressGroupOf(request.ip)}`);
    if (!budget.allowed) throw new DomainProblemException(new RateLimitedError(budget.retryAfterSeconds), { 'Retry-After': String(budget.retryAfterSeconds) });
    const named = this.organizations.originOf(hostOf(request));
    if (named === undefined) throw new NotFoundException(); // a host that can be no organization's: the plain 404 of an unknown route
    const { origin } = named;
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
    const target = `${MCP_AUTHORIZATION_PANEL_PATHS.consent}?${new URLSearchParams({ transaction: started.unwrap().transaction }).toString()}`;
    response.redirect(302, target);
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
  async consent(@Param({ schema: mcpTransactionPathSchema }) path: McpTransactionPath): Promise<McpConsent> {
    const view = this.orFailure(await this.authorization.consent(path.transaction), 'consent');
    return { ...view, scopes: [...view.scopes], expiresAt: view.expiresAt.toISOString() };
  }

  @Post(':transaction/sign-in')
  @Header('Cache-Control', 'no-store')
  @ApiOk(oidcAuthorizationSchema, { status: 201, description: 'Where to send the browser: the provider, for a sign-in with the purpose MCP_AUTHORIZATION that returns to the panel callback' })
  @ApiProblems(400, 422, 500)
  @ApiRateLimited()
  async startSignIn(@Param({ schema: mcpTransactionPathSchema }) path: McpTransactionPath, @Body({ schema: startMcpSignInRequestSchema }) body: StartMcpSignInRequest): Promise<OidcAuthorization> {
    const hosted = this.tenancy.mode === TenancyMode.HOSTED;
    const started = this.orFailure(
      await this.authorization.startSignIn({
        reference: path.transaction,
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
  async bindSignIn(@Param({ schema: mcpTransactionPathSchema }) path: McpTransactionPath, @Body({ schema: bindMcpSignInRequestSchema }) body: BindMcpSignInRequest): Promise<McpSignInBound> {
    return this.orFailure(await this.authorization.bindSignIn({ reference: path.transaction, state: body.state, code: body.code }), 'sign_in');
  }

  @Post(':transaction/approval')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpConsentDecisionSchema, { description: 'Where to send the browser: the AI client, with the code, the state and the issuer' })
  @ApiProblems(400, 422, 500)
  async approve(@Param({ schema: mcpTransactionPathSchema }) path: McpTransactionPath, @Body({ schema: mcpConsentDecisionRequestSchema }) body: McpConsentDecisionRequest): Promise<McpConsentDecision> {
    return this.orFailure(await this.authorization.decide({ reference: path.transaction, csrfToken: body.csrfToken, approve: true }), 'approval');
  }

  @Post(':transaction/denial')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpConsentDecisionSchema, { description: 'Where to send the browser: the AI client, with error=access_denied' })
  @ApiProblems(400, 422, 500)
  async deny(@Param({ schema: mcpTransactionPathSchema }) path: McpTransactionPath, @Body({ schema: mcpConsentDecisionRequestSchema }) body: McpConsentDecisionRequest): Promise<McpConsentDecision> {
    return this.orFailure(await this.authorization.decide({ reference: path.transaction, csrfToken: body.csrfToken, approve: false }), 'denial');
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
