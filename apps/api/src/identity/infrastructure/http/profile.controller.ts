import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, Patch, Post, Put, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes } from '@nestjs/swagger';
import { agentAvatarSchema, agentPreferencesSchema, agentProfileSchema, completeIdentityLinkRequestSchema, oidcAuthorizationSchema, startIdentityLinkRequestSchema, updateAgentPreferencesRequestSchema } from '@tasuke/contracts';
import type { AgentAvatar, AgentPreferences, AgentProfile, CompleteIdentityLinkRequest, OidcAuthorization, StartIdentityLinkRequest, UpdateAgentPreferencesRequest } from '@tasuke/contracts';
import { z } from 'zod';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { ApiRateLimited } from '../../../shared/infrastructure/http/openapi/api-rate-limited.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { redirectOriginRuleOf, tenancyConfig } from '../../../shared/infrastructure/tenancy/tenancy.config.js';
import type { TenancyConfig } from '../../../shared/infrastructure/tenancy/tenancy.config.js';
import { CompleteOwnIdentityLink, StartOwnIdentityLink } from '../../application/own-identity-link.js';
import { IdentityLinkRefusedError } from '../../domain/agent-profile.errors.js';
import { RateLimitedError } from '../../domain/identity.errors.js';
import type { LinkedIdentity } from '../../domain/agent.js';
import { TenantProfileDirectory } from '../tenant-profile.directory.js';
import type { AgentActorRef } from '../../application/actor-ref.assembler.js';
import { ChangeOwnAvatar } from '../../application/change-own-avatar.js';
import { GetCurrentSessionIdentity } from '../../application/get-current-session-identity.js';
import type { CurrentSessionIdentity } from '../../application/get-current-session-identity.js';
import { GetOwnProfile } from '../../application/get-own-profile.js';
import { RemoveOwnAvatar } from '../../application/remove-avatar.js';
import { UnlinkOwnIdentity } from '../../application/unlink-own-identity.js';
import { UpdateOwnPreferences } from '../../application/update-own-preferences.js';
import { AgentAuthGuard, CurrentActor, CurrentSessionId } from './agent-auth.guard.js';
import { avatarWireOf } from './agent-avatar.wire.js';
import { preferencesWireOf } from './agent-preferences.wire.js';
import { AVATAR_UPLOAD_FIELD, AvatarUploadInterceptor } from './avatar-upload.interceptor.js';
import type { UploadedAvatarPart } from './avatar-upload.interceptor.js';

const identityPath = z.object({ provider: z.string().min(1).max(64) });
type IdentityPath = z.infer<typeof identityPath>;

/** Who the request's session signed in as, as the use cases compare it with a linked identity; `null` when the token names no open session. */
const linkedIdentityOf = (session: CurrentSessionIdentity | null): LinkedIdentity | null => (session === null ? null : { provider: session.provider, subject: session.subject });

/**
 * The agent's own profile (ADR-0102 §8), additive to `/v1`. Agent tokens only (golden rule 10: `AgentAuthGuard`; a customer token or an API key is a 401). The guard
 * only authenticates; every route acts on the actor's own agent and its use case's policy decides (golden rule 9). The session the token names (`sid`) tells which
 * identity this request signed in with; a token issued before that claim names none, which the use cases refuse safely.
 */
@Controller({ path: 'me', version: '1' })
@UseGuards(AgentAuthGuard)
export class ProfileController {
  constructor(
    private readonly getOwnProfile: GetOwnProfile,
    private readonly changeOwnAvatar: ChangeOwnAvatar,
    private readonly removeOwnAvatar: RemoveOwnAvatar,
    private readonly updateOwnPreferences: UpdateOwnPreferences,
    private readonly unlinkOwnIdentity: UnlinkOwnIdentity,
    private readonly currentSessionIdentity: GetCurrentSessionIdentity,
    private readonly startOwnIdentityLink: StartOwnIdentityLink,
    private readonly completeOwnIdentityLink: CompleteOwnIdentityLink,
    private readonly tenants: TenantProfileDirectory,
    @Inject(tenancyConfig.KEY) private readonly tenancy: TenancyConfig,
  ) {}

  /** The identity of the request's session, or `null` when its token names no open session of this agent. */
  private async sessionOf(actor: AgentActorRef, sessionId: string | undefined): Promise<CurrentSessionIdentity | null> {
    if (sessionId === undefined) return null;
    return (await this.currentSessionIdentity.execute({ actor, sessionId })).match({ Some: (identity) => identity, None: () => null });
  }

  /** Everything the profile page shows: the name and where it comes from, the e-mail (here only), the avatar, the preferences and the linked identities (never a subject). */
  @Get('profile')
  @Header('Cache-Control', 'private, no-store')
  @ApiOk(agentProfileSchema)
  @ApiProblems(401, 403, 404, 500)
  async get(@CurrentActor() actor: AgentActorRef, @CurrentSessionId() sessionId: string | undefined): Promise<AgentProfile> {
    const session = await this.sessionOf(actor, sessionId);
    const profile = orProblem(await this.getOwnProfile.execute({ actor, currentSession: linkedIdentityOf(session) }));
    return {
      id: profile.id,
      displayName: profile.displayName,
      displayNameProvider: profile.displayNameProvider,
      email: profile.email,
      avatar: avatarWireOf(profile.id, profile.avatar),
      preferences: preferencesWireOf(profile.preferences),
      // §4.2: always answered (the contract): `null` both when none was recorded and when the sign-ins could not be read.
      identities: profile.identities.map(({ lastSignInAt, ...identity }) => ({ ...identity, lastSignInAt: lastSignInAt?.toISOString() ?? null })),
    };
  }

  /**
   * ADR-0102 §2.1-§2.3: a new image, the browser's square crop, as the multipart field `file` (at most 1 MB, 413 `AVATAR_TOO_LARGE` beyond, cut while it streams). Its
   * type is read from its bytes, never from a name or a declared type: PNG, JPEG or WebP (415 `UNSUPPORTED_AVATAR_TYPE` otherwise); 422 `INVALID_AVATAR_IMAGE` for one
   * that cannot be decoded or is under 128 px, or a request without the file. Stored re-encoded as WebP 256 and 64 px, without metadata; answers the new avatar.
   */
  @Put('avatar')
  @UseInterceptors(AvatarUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    required: true,
    schema: { type: 'object', required: [AVATAR_UPLOAD_FIELD], properties: { [AVATAR_UPLOAD_FIELD]: { type: 'string', format: 'binary', description: 'The cropped image (PNG, JPEG or WebP), at most 1 MB' } } },
  })
  @ApiOk(agentAvatarSchema, { description: 'The new avatar' })
  @ApiProblems(400, 401, 403, 404, 409, 413, 415, 422, 500)
  async uploadAvatar(@UploadedFile() file: UploadedAvatarPart | undefined, @CurrentActor() actor: AgentActorRef): Promise<AgentAvatar> {
    const bytes = file === undefined ? new Uint8Array(0) : new Uint8Array(file.buffer);
    const done = orProblem(await this.changeOwnAvatar.execute({ actor, agentId: actor.agentId, image: { kind: 'UPLOAD', bytes } }));
    return avatarWireOf(actor.agentId, { version: done.avatarVersion });
  }

  /**
   * ADR-0102 §2.7: «use the photo of my account», once: the picture the trusted provider of THIS session sent at sign-in, downloaded (bounded), checked and stored as an
   * upload would be. 422 `PROVIDER_PICTURE_UNAVAILABLE` with a `reason`: `UNTRUSTED_PROVIDER` (Google personal accounts, the bridge), `NOT_LINKED`, `NO_PICTURE`,
   * `FETCH_FAILED`, or `SESSION_UNKNOWN` (a token issued before sessions were named: available after the next sign-in or refresh).
   */
  @Post('avatar/from-provider')
  @HttpCode(200)
  @ApiOk(agentAvatarSchema, { description: 'The new avatar' })
  @ApiProblems(401, 403, 404, 409, 413, 415, 422, 500)
  async avatarFromProvider(@CurrentActor() actor: AgentActorRef, @CurrentSessionId() sessionId: string | undefined): Promise<AgentAvatar> {
    const session = await this.sessionOf(actor, sessionId);
    const image = { kind: 'PROVIDER', provider: session?.provider ?? null, pictureUrl: session?.pictureUrl ?? null } as const;
    const done = orProblem(await this.changeOwnAvatar.execute({ actor, agentId: actor.agentId, image }));
    return avatarWireOf(actor.agentId, { version: done.avatarVersion });
  }

  /** ADR-0102 §2.6: back to the initials. Idempotent: 204 with or without an image. */
  @Delete('avatar')
  @ApiNoContent({ description: 'The agent shows its initials' })
  @ApiProblems(401, 403, 404, 409, 500)
  async removeAvatar(@CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.removeOwnAvatar.execute({ actor, agentId: actor.agentId }));
  }

  /** ADR-0102 §5: a partial merge of the agent's preferences, each value validated (422 `INVALID_AGENT_PREFERENCES` naming the field). Answers them all, as they are now. */
  @Patch('preferences')
  @ApiOk(agentPreferencesSchema, { description: 'The preferences after the merge' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async updatePreferences(@Body({ schema: updateAgentPreferencesRequestSchema }) body: UpdateAgentPreferencesRequest, @CurrentActor() actor: AgentActorRef): Promise<AgentPreferences> {
    const done = orProblem(await this.updateOwnPreferences.execute({ actor, agentId: actor.agentId, preferences: body }));
    return preferencesWireOf(done.preferences);
  }

  /**
   * ADR-0102 §4.5: unlinks the agent's identity at a provider; the panel sessions opened with it are revoked. Never the current session's (409
   * `CURRENT_SESSION_IDENTITY_CANNOT_BE_UNLINKED`), never the last one or the last at an enabled provider (409 `LAST_IDENTITY_CANNOT_BE_UNLINKED`); 404
   * `IDENTITY_NOT_LINKED` for a provider it holds none at. A token that names no session (issued before sessions were named) cannot tell which identity is the
   * current one: 409 `CURRENT_SESSION_UNKNOWN`, nothing unlinked, until the next sign-in or refresh.
   */
  @Delete('identities/:provider')
  @ApiNoContent({ description: 'The identity is no longer linked' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async unlinkIdentity(@Param({ schema: identityPath }) path: IdentityPath, @CurrentActor() actor: AgentActorRef, @CurrentSessionId() sessionId: string | undefined): Promise<void> {
    const session = await this.sessionOf(actor, sessionId);
    orProblem(await this.unlinkOwnIdentity.execute({ actor, agentId: actor.agentId, provider: path.provider, currentSession: linkedIdentityOf(session) }));
  }

  /**
   * ADR-0102 §4.4: starts linking an identity of another usable code-flow provider of the organization (never a bridge): where to send the browser, with the account
   * chooser. The attempt is single use and bound to this agent. 422 `IDENTITY_LINK_REFUSED` for a provider it cannot use or a redirect URI it did not register (F82,
   * hosted mode: the organization's own panel only); 404 without a signing key.
   */
  @Post('identities/link')
  @Header('Cache-Control', 'no-store')
  @ApiOk(oidcAuthorizationSchema, { status: 201, description: "Where to send the browser: the provider's authorization endpoint with the attempt's state, nonce and PKCE challenge" })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async startLink(@Body({ schema: startIdentityLinkRequestSchema }) body: StartIdentityLinkRequest, @CurrentActor() actor: AgentActorRef): Promise<OidcAuthorization> {
    const tenant = await this.tenants.profileOf(actor.tenantId);
    const rule = redirectOriginRuleOf(this.tenancy, tenant.isSome() ? tenant.unwrap().slug : undefined);
    if (rule.kind === 'UNAVAILABLE') throw new DomainProblemException(new IdentityLinkRefusedError('REDIRECT_URI_NOT_ALLOWED')); // fail closed, as the sign-in does
    const started = orProblem(
      await this.startOwnIdentityLink.execute({ actor, provider: body.provider, redirectUri: body.redirectUri, ...(rule.kind === 'ORIGIN' ? { redirectOrigin: rule.origin } : {}) }),
    );
    return { authorizationUrl: started.authorizationUrl, expiresAt: started.expiresAt.toISOString() };
  }

  /**
   * ADR-0102 §4.4: finishes the link with what the provider sent the browser back with, for the agent that started it; no session is opened. 422
   * `IDENTITY_LINK_REFUSED` for a state that is unknown, used, expired or another agent's, or a code or token that does not verify (start again); 409
   * `IDENTITY_ALREADY_LINKED` when another agent holds that account; 503 `SIGN_IN_RESTART_REQUIRED` when the provider cannot answer (the attempt is spent); 429
   * `RATE_LIMITED` with `Retry-After` once the verified identity spent the budget its sign-ins share.
   */
  @Post('identities/link/callback')
  @HttpCode(204)
  @ApiNoContent({ description: 'The identity is linked to the agent' })
  @ApiProblems(401, 403, 404, 409, 422, 500, 503)
  @ApiRateLimited()
  async completeLink(@Body({ schema: completeIdentityLinkRequestSchema }) body: CompleteIdentityLinkRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    const done = await this.completeOwnIdentityLink.execute({ actor, state: body.state, code: body.code });
    if (done.isErr()) {
      const error = done.unwrapErr();
      if (error instanceof RateLimitedError) throw new DomainProblemException(error, { 'Retry-After': String(error.retryAfterSeconds) });
    }
    orProblem(done);
  }
}
