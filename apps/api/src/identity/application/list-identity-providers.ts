import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ProviderKind, ProviderManagement } from '../domain/agent-identity-provider.js';
import { clientKeySchedule } from '../domain/oidc-settings.js';
import type { ClientAuthMethod, JitSettings } from '../domain/oidc-settings.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import type { IdentityProviderAdministrationPolicy } from './identity-provider-administration.policy.js';

export interface ListIdentityProvidersQuery {
  readonly actor: ActorRef;
}

/** The settings of an OIDC or Google Workspace provider a TENANT_ADMIN reads: never its client secret or a private key (ADR-0046 §4, write-only). */
export interface OidcProviderRow {
  readonly clientId: string;
  readonly clientAuthMethod: ClientAuthMethod;
  readonly redirectUris: readonly string[];
  readonly allowedDomains: readonly string[];
  readonly jit: JitSettings;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  /**
   * `private_key_jwt`: the keys Tasuke publishes, newest first: their ids and ages, never a key. `signsFrom` and `signing` (F64): when a key starts signing (after its
   * publish grace, F50) and whether it is the one signing now.
   */
  readonly clientKeys?: ReadonlyArray<{ readonly kid: string; readonly createdAt: Date; readonly certificateExpiresAt?: Date; readonly signsFrom: Date; readonly signing: boolean }>;
}

/** What a TENANT_ADMIN reads of a provider: its configuration. A BRIDGE has no secret; an OIDC provider's is write-only and never here. */
export interface IdentityProviderRow {
  readonly id: string;
  readonly slug: string;
  readonly kind: ProviderKind;
  readonly displayName: string;
  readonly managedBy: ProviderManagement;
  readonly enabled: boolean;
  readonly issuer: string;
  readonly jwksUri: string;
  /** `null` for a provider of the environment and for the OIDC kinds. */
  readonly ssoUrl: string | null;
  readonly createdAt: Date;
  /** ADR-0102 §4.3: where agents manage their account (Google's prefilled for the Google kinds), or `null`. */
  readonly accountManagementUrl: string | null;
  /** Only for the OIDC kinds. */
  readonly oidc?: OidcProviderRow;
}

/**
 * The providers of the organization that are not deleted, oldest first (ADR-0046 §11): the organization's own and, in single mode, those of the environment (read-only). One
 * small list (`MAX_PROVIDERS_PER_TENANT` of its own), so no pages. The policy answers first.
 */
export class ListIdentityProviders {
  constructor(
    private readonly providers: Pick<AgentIdentityProviderRepository, 'list'>,
    private readonly policy: IdentityProviderAdministrationPolicy,
    private readonly clock: Clock,
  ) {}

  async execute(query: ListIdentityProvidersQuery): Promise<Result<IdentityProviderRow[], InsufficientRoleError>> {
    const allowed = this.policy.check(query.actor);
    if (allowed.isErr()) return allowed;
    const now = this.clock.now();
    return Ok(
      (await this.providers.list()).map((provider): IdentityProviderRow => {
        const { id, slug, displayName, managedBy, enabled, settings, createdAt } = provider.toSnapshot();
        const common = { id, slug, kind: settings.kind, displayName, managedBy, enabled, issuer: settings.issuer, jwksUri: settings.jwksUri, createdAt, accountManagementUrl: provider.accountManagementUrl() };
        if (settings.kind === 'BRIDGE') return { ...common, ssoUrl: settings.ssoUrl };
        const { clientId, credentials, redirectUris, allowedDomains, jit, authorizationEndpoint, tokenEndpoint } = settings;
        const schedule = credentials.method === 'private_key_jwt' ? clientKeySchedule(credentials.keys, now) : [];
        const clientKeys =
          credentials.method === 'private_key_jwt'
            ? {
                clientKeys: credentials.keys.map(({ kid, createdAt: keyCreatedAt, certificate }, index) => ({
                  kid, createdAt: keyCreatedAt, ...(certificate === undefined ? {} : { certificateExpiresAt: certificate.notAfter }),
                  signsFrom: schedule[index]?.signsFrom ?? keyCreatedAt, signing: schedule[index]?.signing ?? false,
                })),
              }
            : {};
        return { ...common, ssoUrl: null, oidc: { clientId, clientAuthMethod: credentials.method, redirectUris, allowedDomains, jit, authorizationEndpoint, tokenEndpoint, ...clientKeys } };
      }),
    );
  }
}
