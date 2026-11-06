import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ProviderManagement } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { IdentityProviderManagedByEnvironmentError, InvalidIdentityProviderDataError } from '../domain/identity-provider.errors.js';
import type {
  IdentityProviderDiscoveryFailedError,
  IdentityProviderIssuerImmutableError,
  IdentityProviderIssuerTakenError,
  IdentityProviderNotFoundError,
  IdentityProviderSlugTakenError,
} from '../domain/identity-provider.errors.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import type { OidcProviderPorts } from './create-identity-provider.js';
import type { IdentityProviderAdministrationPolicy } from './identity-provider-administration.policy.js';
import { loadIdentityProvider } from './load-identity-provider.js';
import { foreignField, oidcEditInputOf, prepareOidcEdit } from './oidc-provider-input.js';
import type { OidcProviderRequest, PreparedOidcEdit } from './oidc-provider-input.js';

export interface UpdateIdentityProviderCommand extends OidcProviderRequest {
  readonly actor: ActorRef;
  /** The caller's text (a path). */
  readonly providerId: string;
  readonly displayName: string;
  /** BRIDGE only, required there. */
  readonly jwksUri?: string | undefined;
  readonly ssoUrl?: string | undefined;
  /** ADR-0102 §4.3 (`SetProviderAccountManagementUrl`): left out, kept; `null`, cleared. Any kind. */
  readonly accountManagementUrl?: string | null | undefined;
  readonly correlationId?: string;
}

export type UpdateIdentityProviderError =
  | InsufficientRoleError
  | IdentityProviderNotFoundError
  | IdentityProviderManagedByEnvironmentError
  | InvalidIdentityProviderDataError
  | IdentityProviderIssuerImmutableError
  | IdentityProviderIssuerTakenError
  | IdentityProviderSlugTakenError
  | IdentityProviderDiscoveryFailedError
  | SecretSealingNotConfiguredError
  | ConcurrencyError;

/**
 * ADR-0046 §11: a TENANT_ADMIN replaces the editable settings of one of the organization's providers (the slug, the kind and the issuer never change: an issuer that is not
 * the provider's is a 409, and moving to another issuer is creating another provider). Idempotent: what did not change is not recorded. A provider of the environment is
 * read-only (§10) and a deleted one is gone. An OIDC provider's discovery is read again (its endpoints may have moved) and a new client secret, when one is sent, is sealed;
 * without one the provider keeps its own (write-only: the API never shows it back).
 */
export class UpdateIdentityProvider {
  constructor(
    private readonly providers: AgentIdentityProviderRepository,
    private readonly policy: IdentityProviderAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly oidc: OidcProviderPorts,
  ) {}

  async execute(command: UpdateIdentityProviderCommand): Promise<Result<void, UpdateIdentityProviderError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    // Read first, outside the transaction: the kind decides what the request may carry, and an OIDC provider's discovery is a network call that never runs inside one.
    const found = await loadIdentityProvider(this.providers, command.providerId);
    if (found.isErr()) return found;
    const before = found.unwrap();
    // A provider of the environment is read-only (§10), whatever the request says: its URLs follow the installation's rule, never judged as an organization's (F38).
    if (before.managedBy === ProviderManagement.ENVIRONMENT) return Err(new IdentityProviderManagedByEnvironmentError());
    const foreign = foreignField(before.kind, command as unknown as Readonly<Record<string, unknown>>);
    if (foreign !== undefined) return Err(new InvalidIdentityProviderDataError(foreign));
    const first = before.oidc();
    let prepared: PreparedOidcEdit | undefined;
    if (first !== undefined) {
      // The issuer never changes (§11): another one is refused before its discovery is asked for, so the answer is the 409, never a failure of a provider that is not this one's.
      const sameIssuer = before.keepsIssuer(command.issuer ?? first.issuer);
      if (sameIssuer.isErr()) return sameIssuer;
      // What needs the network or slow crypto runs here, outside the transaction; nothing of the stored credentials is taken from this first read (F43).
      const edit = await prepareOidcEdit(first.kind, command, { tenantId: command.actor.tenantId, slug: before.slug, current: first, ...this.oidc });
      if (edit.isErr()) return edit;
      prepared = edit.unwrap();
    } else if (command.jwksUri === undefined || command.ssoUrl === undefined || command.issuer === undefined) {
      return Err(new InvalidIdentityProviderDataError(command.issuer === undefined ? 'issuer' : command.jwksUri === undefined ? 'jwksUri' : 'ssoUrl'));
    }
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, UpdateIdentityProviderError>> => {
      const loaded = await loadIdentityProvider(this.providers, command.providerId);
      if (loaded.isErr()) return loaded;
      const provider = loaded.unwrap();
      const current = provider.oidc();
      let updated: Result<void, UpdateIdentityProviderError>;
      if (prepared === undefined || current === undefined) {
        updated = provider.update({ displayName: command.displayName, issuer: command.issuer, jwksUri: command.jwksUri, ssoUrl: command.ssoUrl, accountManagementUrl: command.accountManagementUrl }, ctx);
      } else {
        // F43: the credentials kept are the ones this transaction read: a secret rotated meanwhile by another edit is never reverted.
        const input = oidcEditInputOf(prepared, current, provider.id);
        if (input.isErr()) return input;
        updated = provider.updateOidc({ displayName: command.displayName, ...input.unwrap(), accountManagementUrl: command.accountManagementUrl }, ctx);
      }
      if (updated.isErr()) return updated;
      if (provider.peekEvents().length === 0) return Ok(undefined); // nothing changed: nothing to write
      return this.providers.save(provider);
    });
  }
}
