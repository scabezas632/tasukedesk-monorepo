import { Body, Controller, Delete, Get, Header, Param, Post, Put, Res, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { clientKeyCreatedSchema, createIdentityProviderRequestSchema, identityProviderCreatedSchema, identityProviderListSchema, updateIdentityProviderRequestSchema } from '@tasuke/contracts';
import type { ClientKeyCreated, CreateIdentityProviderRequest, IdentityProviderCreated, IdentityProviderList, UpdateIdentityProviderRequest } from '@tasuke/contracts';
import { GetIdentityProviderClientKeyCertificate, RemoveIdentityProviderClientKey, RotateIdentityProviderClientKey } from '../../application/client-key-administration.js';
import { z } from 'zod';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { AgentActorRef } from '../../application/actor-ref.assembler.js';
import { CreateIdentityProvider } from '../../application/create-identity-provider.js';
import { ClientKeySetUrls } from './client-key-set-urls.js';
import { DeleteIdentityProvider } from '../../application/delete-identity-provider.js';
import { ListIdentityProviders } from '../../application/list-identity-providers.js';
import { SetIdentityProviderEnabled } from '../../application/set-identity-provider-enabled.js';
import { UpdateIdentityProvider } from '../../application/update-identity-provider.js';
import { AgentAuthGuard, CurrentActor } from './agent-auth.guard.js';

/** The id of a provider in a path. Any text up to a bound: what is not a provider's id is "not found" (404), the same as an id that does not exist. */
const providerPath = z.object({ id: z.string().min(1).max(100) });
type ProviderPath = z.infer<typeof providerPath>;
/** A client key of a provider in a path: its `kid`. */
const clientKeyPath = z.object({ id: z.string().min(1).max(100), kid: z.string().min(1).max(64) });
type ClientKeyPath = z.infer<typeof clientKeyPath>;

/** The part of the platform's response the certificate route writes to (its headers); the body is the returned text. */
interface HeaderSink {
  setHeader(name: string, value: string): unknown;
}

/** RFC 7468: the DER in base64, 64 characters a line, between the CERTIFICATE labels. */
const pemOf = (der: string): string => `-----BEGIN CERTIFICATE-----\n${der.match(/.{1,64}/g)?.join('\n') ?? ''}\n-----END CERTIFICATE-----\n`;

/**
 * The agent identity providers of the organization over HTTP (ADR-0046 §11): tenant administration, so every route is an agent's (a Tasuke access token) and the use case
 * decides who may (golden rule 9): the guard only authenticates. An adapter that translates a request into a command with an identified actor (golden rule 3) and an `Err`
 * into a problem. The providers of the environment (single mode) are listed and read-only: changing one is a 409.
 */
@Controller({ path: 'identity-providers', version: '1' })
@UseGuards(AgentAuthGuard)
export class IdentityProvidersController {
  constructor(
    private readonly listProviders: ListIdentityProviders,
    private readonly createProvider: CreateIdentityProvider,
    private readonly updateProvider: UpdateIdentityProvider,
    private readonly setProviderEnabled: SetIdentityProviderEnabled,
    private readonly deleteProvider: DeleteIdentityProvider,
    private readonly rotateClientKey: RotateIdentityProviderClientKey,
    private readonly removeClientKey: RemoveIdentityProviderClientKey,
    private readonly clientKeyCertificate: GetIdentityProviderClientKeyCertificate,
    private readonly keySetUrls: ClientKeySetUrls,
  ) {}

  /** The providers of the organization that are not deleted, oldest first, the environment's included: their configuration, never a secret. */
  @Get()
  @ApiOk(identityProviderListSchema)
  @ApiProblems(401, 403, 500)
  async list(@CurrentActor() actor: AgentActorRef): Promise<IdentityProviderList> {
    const rows = orProblem(await this.listProviders.execute({ actor }));
    const keySetUrlOf = rows.some((row) => row.oidc?.clientKeys !== undefined) ? await this.keySetUrls.forTenant(actor.tenantId) : undefined;
    return {
      items: rows.map(({ oidc, ...row }) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
        ...(oidc === undefined
          ? {}
          : {
              clientId: oidc.clientId,
              clientAuthMethod: oidc.clientAuthMethod,
              authorizationEndpoint: oidc.authorizationEndpoint,
              tokenEndpoint: oidc.tokenEndpoint,
              redirectUris: [...oidc.redirectUris],
              allowedDomains: [...oidc.allowedDomains],
              jit: { enabled: oidc.jit.enabled, allowedDomains: [...oidc.jit.allowedDomains] },
              ...(oidc.clientKeys === undefined ? {} : { clientKeys: oidc.clientKeys.map((key) => ({ kid: key.kid, createdAt: key.createdAt.toISOString(), ...(key.certificateExpiresAt === undefined ? {} : { certificateExpiresAt: key.certificateExpiresAt.toISOString() }), signsFrom: key.signsFrom.toISOString(), signing: key.signing })) }),
              ...(oidc.clientKeys === undefined || keySetUrlOf === undefined ? {} : { keySetUrl: keySetUrlOf(row.slug) }),
            }),
      })),
    };
  }

  /**
   * A provider of the organization, enabled at once. Its URLs must be https on public DNS names (422 naming the field otherwise); its slug must never have been used in the
   * organization and its issuer must be free among its providers (409). At most 25 per organization (409).
   */
  @Post()
  @ApiOk(identityProviderCreatedSchema, { status: 201, description: 'The provider was created, enabled' })
  @ApiProblems(401, 403, 409, 422, 500)
  async create(@Body({ schema: createIdentityProviderRequestSchema }) body: CreateIdentityProviderRequest, @CurrentActor() actor: AgentActorRef): Promise<IdentityProviderCreated> {
    const { providerId } = orProblem(await this.createProvider.execute({ actor, ...body }));
    return { id: providerId };
  }

  /**
   * Replaces the editable settings of a provider of the organization: display name, key set URL and sign-in URL. The slug, the kind and the issuer never change: an issuer
   * that is not the provider's is 409 `IDENTITY_PROVIDER_ISSUER_IMMUTABLE` (another issuer is another provider). Idempotent.
   */
  @Put(':id')
  @ApiNoContent({ description: 'The settings are the ones sent. The issuer must be the provider\'s own: it never changes (409 IDENTITY_PROVIDER_ISSUER_IMMUTABLE)' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async update(@Param({ schema: providerPath }) path: ProviderPath, @Body({ schema: updateIdentityProviderRequestSchema }) body: UpdateIdentityProviderRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.updateProvider.execute({ actor, providerId: path.id, ...body }));
  }

  /** Enables a provider of the organization. Idempotent. */
  @Put(':id/enabled')
  @ApiNoContent({ description: 'The provider is enabled' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async enable(@Param({ schema: providerPath }) path: ProviderPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.setProviderEnabled.execute({ actor, providerId: path.id, enabled: true }));
  }

  /**
   * Disables a provider of the organization: its tokens sign nobody in and every session opened through it ends (ADR-0046 §12). Idempotent. 409 when it is the last enabled
   * provider through which an active tenant admin can sign in (`LAST_ADMIN_SIGN_IN_PROVIDER`).
   */
  @Delete(':id/enabled')
  @ApiNoContent({ description: 'The provider is disabled and the sessions opened through it are over' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async disable(@Param({ schema: providerPath }) path: ProviderPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.setProviderEnabled.execute({ actor, providerId: path.id, enabled: false }));
  }

  /**
   * Deletes a provider of the organization, for good: it is gone for everybody, the sessions opened through it end, its issuer is free again and its slug stays reserved, so
   * no identity linked through it can come back (ADR-0046 §6). The same 409 as disabling when it is the last way in of the tenant admins.
   */
  @Delete(':id')
  @ApiNoContent({ description: 'The provider is deleted' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async remove(@Param({ schema: providerPath }) path: ProviderPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.deleteProvider.execute({ actor, providerId: path.id }));
  }

  /**
   * `private_key_jwt` (ADR-0046 §3): a new key Tasuke generates signs the provider's client assertions from now on; the previous ones stay published at
   * `GET /v1/auth/oidc/{tenant}/{provider}/jwks` until removed. 422 for a provider that does not use `private_key_jwt`, 409 when 3 keys are published already.
   */
  @Post(':id/client-keys')
  @ApiOk(clientKeyCreatedSchema, { status: 201, description: 'The id of the new signing key' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async rotateKey(@Param({ schema: providerPath }) path: ProviderPath, @CurrentActor() actor: AgentActorRef): Promise<ClientKeyCreated> {
    return { kid: orProblem(await this.rotateClientKey.execute({ actor, providerId: path.id })).kid };
  }

  /**
   * F39: the self-signed X.509 certificate of a client key, PEM, for providers that take an uploaded certificate rather than the key set URL (Entra ID). Public data, but the
   * organization's administration: a TENANT_ADMIN's. Valid as long as the key (`certificateExpiresAt` in the list); rotate before it ends. 404 for a key that is not published
   * or was made before certificates.
   */
  @Get(':id/client-keys/:kid/certificate')
  @Header('Cache-Control', 'no-store')
  @ApiResponse({ status: 200, description: 'The certificate, PEM (RFC 7468)', content: { 'application/x-pem-file': { schema: { type: 'string' } } } })
  @ApiProblems(401, 403, 404, 422, 500)
  async certificate(@Param({ schema: clientKeyPath }) path: ClientKeyPath, @CurrentActor() actor: AgentActorRef, @Res({ passthrough: true }) response: HeaderSink): Promise<string> {
    const { slug, kid, der } = orProblem(await this.clientKeyCertificate.execute({ actor, providerId: path.id, kid: path.kid }));
    response.setHeader('Content-Type', 'application/x-pem-file');
    response.setHeader('Content-Disposition', `attachment; filename="${slug}-${kid}.pem"`); // a slug and a kid: [a-z0-9-] and base64url, nothing to escape
    return pemOf(der);
  }

  /** Stops publishing a client key that no longer signs. The signing key cannot be removed (409 `CLIENT_KEY_IN_USE`): rotate first. */
  @Delete(':id/client-keys/:kid')
  @ApiNoContent({ description: 'The key is no longer published' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async removeKey(@Param({ schema: clientKeyPath }) path: ClientKeyPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.removeClientKey.execute({ actor, providerId: path.id, kid: path.kid }));
  }
}
