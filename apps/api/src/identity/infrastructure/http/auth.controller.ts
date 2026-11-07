import { Body, Controller, Get, Header, HttpCode, Inject, Logger, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import {
  problemDetailsSchema,
  accessTokenSchema,
  agentSessionSchema,
  clientJwksSchema,
  completeOidcSignInRequestSchema,
  exchangeTokenRequestSchema,
  oidcAuthorizationSchema,
  openSessionRequestSchema,
  refreshSessionRequestSchema,
  revokeSessionRequestSchema,
  signInOptionsQuerySchema,
  signInOptionsSchema,
  startOidcSignInRequestSchema,
} from '@tasuke/contracts';
import type {
  AccessToken,
  AgentSession,
  ClientJwks,
  CompleteOidcSignInRequest,
  ExchangeTokenRequest,
  OidcAuthorization,
  OpenSessionRequest,
  RefreshSessionRequest,
  RevokeSessionRequest,
  SignInOptions,
  SignInOptionsQuery,
  StartOidcSignInRequest,
} from '@tasuke/contracts';
import { CompleteOidcSignIn } from '../../application/complete-oidc-sign-in.js';
import { StartOidcSignIn } from '../../application/start-oidc-sign-in.js';
import { GetIdentityProviderClientJwks } from '../../application/client-key-administration.js';
import { ListSignInOptions } from '../../application/list-sign-in-options.js';
import { IdentityProviderNotFoundError } from '../../domain/identity-provider.errors.js';
import { PROVIDER_SLUG } from '../../domain/agent-identity-provider.js';
import { CLIENT_JWKS_MAX_AGE_SECONDS } from '../../domain/oidc-settings.js';
import { TENANT_SLUG_MAX_LENGTH } from '../../../shared/kernel/default-tenant.js';
import { z } from 'zod';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ApiRateLimited } from '../../../shared/infrastructure/http/openapi/api-rate-limited.decorator.js';
import { ExchangeAgentToken } from '../../application/exchange-agent-token.js';
import { OpenAgentSession } from '../../application/open-agent-session.js';
import type { OpenedAgentSession } from '../../application/open-agent-session.js';
import { RefreshAgentSession } from '../../application/refresh-agent-session.js';
import { RevokeAgentSession } from '../../application/revoke-agent-session.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError, RateLimitedError, SetupCodeRefusedError, SignInMustRestartError } from '../../domain/identity.errors.js';
import type { AuthenticationFailureReason } from '../../domain/identity.errors.js';
import { AGENT_TOKEN_TTL_SECONDS } from '../jose-agent-tokens.js';
import { ExchangeAddressBrake } from './exchange-address-brake.js';
import { ExchangeAddressGuard } from './exchange-address.guard.js';
import { SignInOptionsAddressGuard } from './sign-in-options-address.guard.js';
import { SetupCodeAddressGuard } from './setup-code-address.guard.js';
import { InvitationAddressGuard } from './invitation-address.guard.js';
import { TenancyMode } from '../../../shared/infrastructure/tenancy/tenancy.config.js';
import { REQUEST_TENANT } from '../../../shared/infrastructure/tenancy/tenancy.tokens.js';
import { redirectOriginRuleOf, tenancyConfig } from '../../../shared/infrastructure/tenancy/tenancy.config.js';
import type { TenancyConfig } from '../../../shared/infrastructure/tenancy/tenancy.config.js';
import type { RequestTenant } from '../../../shared/infrastructure/tenancy/request-tenant.js';
import { ORGANIZATIONS_BY_SLUG, TENANT_RESOLVER } from '../../../shared/infrastructure/directory/directory.tokens.js';
import type { OrganizationsBySlug } from '../../../shared/infrastructure/tenancy/organizations-by-slug.js';
import type { TenantResolver } from '../../../shared/infrastructure/tenancy/tenant-resolver.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { SessionTokens } from '../../application/ports/session-tokens.js';
import { SESSION_TOKENS } from '../../identity.tokens.js';

/** F63: how long a browser or a proxy may keep the sign-in options: a provider enabled or disabled shows on the login page within a minute. */
const SIGN_IN_OPTIONS_MAX_AGE_SECONDS = 60;

/** The organization and the provider of a client key set, by their slugs. */
const clientJwksPath = z.object({ tenant: z.string().min(1).max(TENANT_SLUG_MAX_LENGTH), provider: z.string().regex(PROVIDER_SLUG) });
type ClientJwksPath = z.infer<typeof clientJwksPath>;

/**
 * ADR-0016. Servers only (the panel BFF, a backoffice backend): never called from a browser. Two limits (docs/07), both a 429 with `Retry-After`: the budget of each
 * VERIFIED identity (in `ExchangeAgentToken`, so every agent has its own whatever the address of the server) and a coarse brake per client address that spends a unit
 * per attempt before the token is looked at and gives it back only when a token was issued (`ExchangeAddressGuard`, `ExchangeAddressBrake`). Answers 404 when the deployment configured no
 * signing key: the feature does not exist there, and 503 would read as a transient outage. The providers are each organization's (ADR-0046): one without an enabled provider gets
 * the generic 401. A 503 is reserved for a provider whose key set cannot be fetched (retry later).
 */
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly exchangeAgentToken: ExchangeAgentToken,
    private readonly openAgentSession: OpenAgentSession,
    private readonly refreshAgentSession: RefreshAgentSession,
    private readonly revokeAgentSession: RevokeAgentSession,
    private readonly addressBrake: ExchangeAddressBrake,
    /** No guard authenticates these routes (the token or the refresh token in the body is the credential): the tenant of the request is stamped here (ADR-0030). */
    @Inject(REQUEST_TENANT) private readonly tenant: RequestTenant,
    /** A refresh token names its session, and the global directory knows the tenant of the session (ADR-0030 §3). */
    @Inject(TENANT_RESOLVER) private readonly tenants: Pick<TenantResolver, 'stampFromSessionToken' | 'stampFromTenantSlug'>,
    /** S9: the organization a sign-in names by its slug; reserved slugs and organizations that are not ACTIVE are never found. */
    @Inject(ORGANIZATIONS_BY_SLUG) private readonly organizations: Pick<OrganizationsBySlug, 'stamp'>,
    @Inject(SESSION_TOKENS) private readonly sessionTokens: Pick<SessionTokens, 'hashOf'>,
    /** F82: in hosted mode, the base of the organizations' panel subdomains (`PANEL_BASE_URL`). */
    @Inject(tenancyConfig.KEY) private readonly tenancy: TenancyConfig,
    private readonly startOidcSignIn: StartOidcSignIn,
    private readonly completeOidcSignIn: CompleteOidcSignIn,
    private readonly clientJwks: GetIdentityProviderClientJwks,
    private readonly signInOptions: ListSignInOptions,
  ) {}

  /**
   * The tenant of a refresh or a logout: that of the session holding the token, from the global directory, stamped before the session is read in it. A token no
   * session holds (or that is not shaped like one) belongs to no tenant: the request gets the tenant of the configured mode (single: the default one), where the use
   * case finds nothing and answers as it does for any unknown token (401, or 204 for a logout), so nothing tells a token of another tenant from garbage. Hosted mode
   * has no such tenant (`None`): the route answers the same itself. A session of a suspended organization (F17, Q4) is `SUSPENDED`: nothing of it is read, a refresh
   * is the generic 401 of any refused refresh and a logout the 204 (the session stays until it expires or the operator's suspension revokes it, S10).
   */
  private async sessionTenantOf(refreshToken: string): Promise<Option<TenantId> | 'SUSPENDED'> {
    const hash = this.sessionTokens.hashOf(refreshToken);
    const tenant = hash === undefined ? undefined : await this.tenants.stampFromSessionToken(hash);
    if (tenant?.kind === 'ACTIVE') return Some(tenant.tenantId);
    if (tenant?.kind === 'SUSPENDED') return 'SUSPENDED';
    return this.tenant.stamp();
  }

  /**
   * The tenant of a sign-in (ADR-0046 §8): the organization the body names by its slug, or, without one, the tenant of the configured mode (single: the default one;
   * hosted: none, S9). A slug that names no ACTIVE organization (unknown, reserved or suspended) stamps nothing and THROWS the generic 401 of any failed sign-in (logged
   * under the door's key with a constant reason), and so does a missing slug in hosted mode, so nobody learns which organizations exist; the address brake keeps the unit
   * it spent.
   */
  private async signInTenantOf(slug: string | undefined, door: string): Promise<TenantId> {
    const tenant = slug === undefined ? this.tenant.stamp() : await this.organizations.stamp(slug);
    if (tenant.isSome()) return tenant.unwrap();
    return this.refuseSignIn(door, slug === undefined ? 'TENANT_REQUIRED' : 'UNKNOWN_TENANT');
  }

  /**
   * A sign-in the controller itself refuses before any use case runs: logged like a refusal of the use case (`<door>_failed reason=<reason>`) and answered with the
   * same generic 401, so the caller cannot tell it from any other refused sign-in.
   */
  private refuseSignIn(door: string, reason: AuthenticationFailureReason): never {
    const refused: Result<never, AuthenticationFailedError> = Err(new AuthenticationFailedError(reason));
    this.logOrThrowRefusal(refused, door, 'identity');
    return orProblem(refused);
  }

  @Post('exchange')
  @UseGuards(ExchangeAddressGuard)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store') // RFC 6749 5.1: a token response is never cached
  @ApiOk(accessTokenSchema, { description: `A Tasuke agent access token, valid for ${AGENT_TOKEN_TTL_SECONDS / 60} minutes` })
  @ApiProblems(401, 404, 422, 500, 503)
  @ApiRateLimited()
  async exchange(@Body({ schema: exchangeTokenRequestSchema }) body: ExchangeTokenRequest, @Req() request: { readonly ip?: string }): Promise<AccessToken> {
    const tenantId = await this.signInTenantOf(body.tenant, 'token_exchange');
    const result = await this.exchangeAgentToken.execute({ tenantId, subjectToken: body.subjectToken });
    this.logOrThrowRefusal(result, 'token_exchange', 'identity');
    const issued = orProblem(result);
    // A token was issued: this was a login, not a knock. The guard spent a unit of the address before anything was verified; every other outcome (garbage, a provider outage, a
    // verified identity no active agent holds, the budget of an identity) keeps it. The signal is the success itself, not a reason.
    await this.refundQuietly(request.ip);
    return { accessToken: issued.accessToken, tokenType: 'Bearer', expiresIn: issued.expiresIn };
  }

  /**
   * ADR-0040. Opens the server-side session of the panel BFF: the same admission as the exchange (the same two limits, the same 404, 503 and 401) and, besides the access token, a refresh
   * token that exists only in this response. Servers only: the refresh token never reaches a browser.
   */
  @Post('sessions')
  @UseGuards(ExchangeAddressGuard)
  @Header('Cache-Control', 'no-store')
  @ApiOk(agentSessionSchema, { status: 201, description: `A session: a Tasuke agent access token (${AGENT_TOKEN_TTL_SECONDS / 60} minutes), the refresh token (shown once, rotates on every refresh) and when the session ends at the latest` })
  @ApiProblems(401, 404, 422, 500, 503)
  @ApiRateLimited()
  async openSession(@Body({ schema: openSessionRequestSchema }) body: OpenSessionRequest, @Req() request: { readonly ip?: string }): Promise<AgentSession> {
    const tenantId = await this.signInTenantOf(body.tenant, 'session_open');
    const result = await this.openAgentSession.execute({ tenantId, subjectToken: body.subjectToken });
    this.logOrThrowRefusal(result, 'session_open', 'identity');
    const opened = orProblem(result);
    await this.refundQuietly(request.ip); // a session was opened: a login, not a knock
    return sessionOf(opened);
  }

  /**
   * ADR-0040. A refresh token for a new access token AND a new refresh token; the one presented is retired. Every refusal is the same 401 (an unknown, retired, expired or revoked token
   * look alike). The new refresh token is DERIVED from the one presented and a server secret, so the call is idempotent inside a 30 second grace window: repeating it with the token that
   * was just retired (the answer was lost, or a slow original finishes after its retry; R4 revised) gives the same pair and changes nothing. Any other retired token, or that one after the
   * window, revokes the session. The 409 is declared but not expected: a refresh that loses a write race re-reads and settles on what the winner wrote; the BFF does not repeat a 409.
   * Limits: the address brake of the exchange (a success gives its unit back) and a budget per session (429 with `Retry-After`).
   */
  @Post('sessions/refresh')
  @UseGuards(ExchangeAddressGuard)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOk(agentSessionSchema, { description: 'A new access token and a new refresh token; the previous refresh token no longer works' })
  @ApiProblems(401, 404, 409, 422, 500)
  @ApiRateLimited()
  async refreshSession(@Body({ schema: refreshSessionRequestSchema }) body: RefreshSessionRequest, @Req() request: { readonly ip?: string }): Promise<AgentSession> {
    const tenantId = await this.sessionTenantOf(body.refreshToken);
    const result =
      tenantId === 'SUSPENDED'
        ? Err(new AuthenticationFailedError('TENANT_SUSPENDED'))
        : tenantId.isSome()
          ? await this.refreshAgentSession.execute({ tenantId: tenantId.unwrap(), refreshToken: body.refreshToken })
          : Err(new AuthenticationFailedError('SESSION_INVALID')); // hosted mode: what the use case answers for a token no session holds
    this.logOrThrowRefusal(result, 'session_refresh', 'session');
    const refreshed = orProblem(result);
    await this.refundQuietly(request.ip);
    return sessionOf(refreshed);
  }

  /**
   * ADR-0040. The logout of the panel: ends the session of a refresh token (the current one or a retired one). 204 also for a token that is unknown or of a session that is over, so
   * the route cannot be used to learn which tokens exist. It shares the address brake and gives nothing back: a knock and a logout look alike.
   */
  @Post('sessions/revocation')
  @UseGuards(ExchangeAddressGuard)
  @Header('Cache-Control', 'no-store')
  @ApiNoContent({ description: 'The session of the token is over, or there was none' })
  @ApiProblems(409, 422, 500)
  @ApiRateLimited()
  async revokeSession(@Body({ schema: revokeSessionRequestSchema }) body: RevokeSessionRequest): Promise<void> {
    const tenantId = await this.sessionTenantOf(body.refreshToken);
    if (tenantId === 'SUSPENDED' || tenantId.isNone()) return; // a suspended organization's session, or hosted mode's token no session holds: ends nothing, as the use case answers it
    orProblem(await this.revokeAgentSession.execute({ tenantId: tenantId.unwrap(), refreshToken: body.refreshToken }));
  }

  /**
   * ADR-0046 §3: starts a sign-in through an OIDC or Google Workspace provider of the organization (the body names it by its slug, as the exchange does): the API is the OIDC client,
   * the BFF sends the browser to the URL this answers. The redirect URI must be one the provider registered, exactly, and in hosted mode also on the organization's own panel subdomain (F82). An unknown organization or provider, a bridge, a disabled
   * provider or another redirect URI are the generic 401. Spends a unit of the address brake and gives none back: starting proves nothing, and each start keeps an attempt for ten
   * minutes. 404 without a signing key (no session could be opened at the end). ADR-0052 §4: `setupCode` (single mode only) makes the return claim an installation without an
   * administrator; a code that is not valid, and any code in hosted mode, is the generic 401, and the starts that bring one have their own limit per address. ADR-0069 §6:
   * `invitation` (both modes, never with `setupCode`: 422) makes the return link the identity to the invited agent; one that is not valid is the generic 401, with its own
   * limit per address too. `selectAccount` («Probar con otra cuenta») asks the provider for its account chooser (the fixed `prompt=select_account`); nothing else of a prompt comes from a caller.
   */
  @Post('oidc/authorizations')
  @UseGuards(ExchangeAddressGuard, SetupCodeAddressGuard, InvitationAddressGuard)
  @Header('Cache-Control', 'no-store')
  @ApiOk(oidcAuthorizationSchema, { status: 201, description: 'Where to send the browser: the provider\'s authorization endpoint with the state, the nonce and the PKCE challenge of a new attempt' })
  @ApiProblems(401, 404, 409, 422, 500)
  @ApiRateLimited()
  async startOidc(@Body({ schema: startOidcSignInRequestSchema }) body: StartOidcSignInRequest): Promise<OidcAuthorization> {
    const tenantId = await this.signInTenantOf(body.tenant, 'oidc_sign_in_start');
    // F82, hosted mode: the organization was named by its slug (required there), and only its own panel subdomain may receive the browser back. F84: an origin that cannot be
    // built refuses the sign-in like any other redirect URI, never skips the check.
    const rule = redirectOriginRuleOf(this.tenancy, body.tenant);
    if (rule.kind === 'UNAVAILABLE') return this.refuseSignIn('oidc_sign_in_start', 'REDIRECT_URI_NOT_ALLOWED'); // fail closed: the use case never runs
    const redirectOrigin = rule.kind === 'ORIGIN' ? rule.origin : undefined;
    if (body.setupCode !== undefined && this.tenancy.mode !== TenancyMode.SINGLE) return this.refuseSignIn('oidc_sign_in_start', 'SETUP_CODE_INVALID'); // ADR-0052: never in hosted mode
    const result = await this.startOidcSignIn.execute({
      tenantId,
      provider: body.provider,
      redirectUri: body.redirectUri,
      ...(redirectOrigin !== undefined && { redirectOrigin }),
      ...(body.setupCode !== undefined && { setupCode: body.setupCode }),
      ...(body.invitation !== undefined && { invitation: body.invitation }),
      ...(body.selectAccount === true && { selectAccount: true }),
    });
    this.logOrThrowRefusal(result, 'oidc_sign_in_start', 'identity');
    const started = orProblem(result);
    return { authorizationUrl: started.authorizationUrl, expiresAt: started.expiresAt.toISOString() };
  }

  /**
   * ADR-0046 §3, ADR-0040: finishes the sign-in with what the provider sent the browser back with, and opens the usual panel session (the same answer as `POST /v1/auth/sessions`).
   * The attempt is used once and names the organization. Every refusal is the generic 401 (an unknown, used or expired state; a code the provider refused; an ID token that does
   * not verify or lacks the attempt's nonce; an identity no active agent holds); 503 `SIGN_IN_RESTART_REQUIRED` when the provider cannot answer (F48): the attempt is spent,
   * so the BFF starts a new sign-in, never repeats this one. ADR-0069 §7: a sign-in that started with an agent invitation links the identity to the invited agent, and
   * 409 `IDENTITY_LINKED_TO_ANOTHER_AGENT` says the account belongs to another agent (the invitation stays live). The address brake gives its unit back on a success.
   */
  @Post('oidc/sessions')
  @UseGuards(ExchangeAddressGuard)
  @Header('Cache-Control', 'no-store')
  @ApiOk(agentSessionSchema, { status: 201, description: 'A session, as POST /v1/auth/sessions answers it' })
  @ApiProblems(401, 404, 422, 500)
  @ApiResponse({
    status: 409,
    description:
      'IDENTITY_LINKED_TO_ANOTHER_AGENT: the sign-in started with an agent invitation, and the account the person signed in with is already linked to another agent of the organization. The invitation stays valid: sign in again with it using another account. CONCURRENT_MODIFICATION: another change won a race; start a new sign-in',
    standardSchema: problemDetailsSchema,
  })
  @ApiResponse({
    status: 503,
    description:
      'SIGN_IN_RESTART_REQUIRED: the identity provider could not answer. The sign-in attempt is spent (single use, like the code at the provider): start a new sign-in with POST /v1/auth/oidc/authorizations; repeating this request with the same state and code always fails (401)',
    standardSchema: problemDetailsSchema,
  })
  @ApiRateLimited()
  async completeOidc(@Body({ schema: completeOidcSignInRequestSchema }) body: CompleteOidcSignInRequest, @Req() request: { readonly ip?: string }): Promise<AgentSession> {
    const result = await this.completeOidcSignIn.execute({ state: body.state, code: body.code });
    this.logOrThrowRefusal(result, 'oidc_sign_in', 'identity');
    const opened = orProblem(result);
    await this.refundQuietly(request.ip);
    return sessionOf(opened);
  }

  /**
   * F63: the ways to sign in to an organization, for its login page: the enabled providers by slug, display name and kind, and a bridge's `ssoUrl` (F68), never
   * the rest of their configuration. Public (nobody is signed in yet) and briefly cacheable. The organization is the `tenant` slug or, without one, that of the configured mode (single: the default one;
   * hosted: none, S9). A slug that names no ACTIVE organization (unknown, reserved or suspended) answers 200 with the same empty list as one without providers, never 404, so
   * nobody learns which organizations exist. F67: counted per address by a
   * lenient limit of its own, never by the sign-in brake, so login-page loads through the panel's server never shut sign-in.
   */
  @Get('sign-in-options')
  @UseGuards(SignInOptionsAddressGuard)
  @Header('Cache-Control', `public, max-age=${SIGN_IN_OPTIONS_MAX_AGE_SECONDS}`)
  @ApiOk(signInOptionsSchema, { description: 'The enabled providers of the organization, oldest first: slug, display name and kind' })
  @ApiProblems(422, 500)
  @ApiRateLimited()
  async signInOptionsOf(@Query({ schema: signInOptionsQuerySchema }) query: SignInOptionsQuery): Promise<SignInOptions> {
    const tenant = query.tenant === undefined ? this.tenant.stamp() : await this.organizations.stamp(query.tenant);
    if (tenant.isNone()) return { items: [] };
    return { items: [...(await this.signInOptions.execute({ tenantId: tenant.unwrap() }))] };
  }

  /**
   * ADR-0046 §3, `private_key_jwt`: the public keys of Tasuke's client assertions for one provider of an organization, for that provider to fetch (the URL its administrator
   * registers there). Public, unauthenticated and cacheable; public keys only. An organization or a provider that does not exist, or one that does not use `private_key_jwt`,
   * is 404.
   */
  @Get('oidc/:tenant/:provider/jwks')
  @Header('Cache-Control', `public, max-age=${CLIENT_JWKS_MAX_AGE_SECONDS}`) // F50: the rotation grace is derived from it
  @ApiOk(clientJwksSchema, { description: 'The JSON Web Key Set of the client keys (RFC 7517)' })
  @ApiProblems(404, 422, 500)
  async clientKeys(@Param({ schema: clientJwksPath }) path: ClientJwksPath): Promise<ClientJwks> {
    const tenant = await this.tenants.stampFromTenantSlug(path.tenant);
    if (tenant.isNone()) return orProblem(Err(new IdentityProviderNotFoundError()));
    const { keys } = orProblem(await this.clientJwks.execute({ tenantId: tenant.unwrap(), provider: path.provider }));
    return clientJwksSchema.parse({ keys });
  }

  /**
   * Logs what operators see of a refused attempt, under the keys of the door that was knocked on (`token_exchange`, `session_open`, `session_refresh`): a constant reason, the configured
   * provider slug when the provider vouched for the token, and which budget said no. Never the token, the subject or an address. It THROWS when the budget said no (a 429 with its
   * `Retry-After`); every other refusal is returned by the use case and raised by `orProblem` at the call site.
   */
  private logOrThrowRefusal(result: Result<unknown, DomainError>, door: string, scope: 'identity' | 'session'): void {
    if (result.isOk()) return;
    const error = result.unwrapErr();
    if (error instanceof AuthenticationFailedError) this.logger.warn(`${door}_failed reason=${error.reason}${error.provider === undefined ? '' : ` provider=${error.provider}`}`);
    if (error instanceof SetupCodeRefusedError) this.logger.warn(`${door}_failed reason=SETUP_CODE_INVALID`); // never the code
    if (error instanceof RateLimitedError) {
      this.logger.warn(`${door}_rate_limited scope=${scope}`); // nothing about the identity or the session
      throw new DomainProblemException(error, { 'Retry-After': String(error.retryAfterSeconds) });
    }
    // The configured provider slug and a constant reason: enough to page the right team, nothing about the token.
    if (error instanceof IdentityProviderUnavailableError || error instanceof SignInMustRestartError) this.logger.warn(`${door}_provider_unavailable provider=${error.provider} reason=${error.reason}`);
  }

  /**
   * Gives the address unit back after a success. It runs AFTER the token was issued and the session saved or rotated, so it cannot be allowed to fail the request: the caller would
   * lose an answer for something that is already committed (a rotated refresh token it never received). A failure costs the address one unit; it is logged by a constant key.
   */
  private async refundQuietly(address: string | undefined): Promise<void> {
    try {
      await this.addressBrake.refund(address);
    } catch {
      this.logger.warn('address_brake_refund_failed');
    }
  }
}

const sessionOf = (session: OpenedAgentSession): AgentSession => ({
  accessToken: session.accessToken,
  tokenType: 'Bearer',
  expiresIn: session.expiresIn,
  refreshToken: session.refreshToken,
  sessionExpiresAt: session.sessionExpiresAt.toISOString(),
});
