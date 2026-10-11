import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { ClientKeyNotFoundError, IdentityProviderNotFoundError } from '../domain/identity-provider.errors.js';
import type {
  ClientKeyInUseError,
  ClientKeyLimitReachedError,
  IdentityProviderIssuerTakenError,
  IdentityProviderManagedByEnvironmentError,
  IdentityProviderSlugTakenError,
  InvalidIdentityProviderDataError,
} from '../domain/identity-provider.errors.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import type { IdentityProviderAdministrationPolicy } from './identity-provider-administration.policy.js';
import { loadIdentityProvider } from './load-identity-provider.js';
import type { ClientKeyFactory } from './ports/client-keys.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';

type SaveError = ConcurrencyError | IdentityProviderSlugTakenError | IdentityProviderIssuerTakenError;

export interface RotateClientKeyCommand {
  readonly actor: ActorRef;
  /** The caller's text (a path). */
  readonly providerId: string;
  readonly correlationId?: string;
}

export type RotateClientKeyError =
  | InsufficientRoleError | IdentityProviderNotFoundError | IdentityProviderManagedByEnvironmentError | InvalidIdentityProviderDataError | ClientKeyLimitReachedError
  | SecretSealingNotConfiguredError | SaveError;

/**
 * ADR-0046 §3, `private_key_jwt`: a TENANT_ADMIN rotates the key Tasuke signs the provider's client assertions with. A new key pair is generated (its private half sealed) and
 * signs from now on; the old ones stay published until removed, so the provider keeps verifying while it fetches the new one. Answers the new `kid`.
 */
export class RotateIdentityProviderClientKey {
  constructor(
    private readonly providers: AgentIdentityProviderRepository,
    private readonly policy: IdentityProviderAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly clientKeys: ClientKeyFactory,
    private readonly clock: Clock,
  ) {}

  async execute(command: RotateClientKeyCommand): Promise<Result<{ readonly kid: string }, RotateClientKeyError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const found = await loadIdentityProvider(this.providers, command.providerId);
    if (found.isErr()) return found;
    // Generated outside the transaction (an RSA key pair takes a while): a key of a rotation that then fails is simply never stored.
    const key = await this.clientKeys.create({ tenantId: command.actor.tenantId, slug: found.unwrap().slug }, this.clock.now());
    if (key.isErr()) return key;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<{ readonly kid: string }, RotateClientKeyError>> => {
      const loaded = await loadIdentityProvider(this.providers, command.providerId);
      if (loaded.isErr()) return loaded;
      const provider = loaded.unwrap();
      const added = provider.addClientKey(key.unwrap(), ctx);
      if (added.isErr()) return added;
      const saved = await this.providers.save(provider);
      if (saved.isErr()) return saved;
      return Ok({ kid: key.unwrap().kid });
    });
  }
}

export interface RemoveClientKeyCommand {
  readonly actor: ActorRef;
  readonly providerId: string;
  readonly kid: string;
  readonly correlationId?: string;
}

export type RemoveClientKeyError =
  | InsufficientRoleError | IdentityProviderNotFoundError | IdentityProviderManagedByEnvironmentError | ClientKeyNotFoundError | ClientKeyInUseError | SaveError;

/** Stops publishing a client key that no longer signs (after a rotation). The signing key is refused (409): rotate first. */
export class RemoveIdentityProviderClientKey {
  constructor(
    private readonly providers: AgentIdentityProviderRepository,
    private readonly policy: IdentityProviderAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RemoveClientKeyCommand): Promise<Result<void, RemoveClientKeyError>> {
    const allowed = this.policy.check(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, RemoveClientKeyError>> => {
      const loaded = await loadIdentityProvider(this.providers, command.providerId);
      if (loaded.isErr()) return loaded;
      const provider = loaded.unwrap();
      const removed = provider.removeClientKey(command.kid, ctx);
      if (removed.isErr()) return removed;
      return this.providers.save(provider);
    });
  }
}

export interface GetClientKeyCertificateQuery {
  readonly actor: ActorRef;
  /** The caller's text (a path). */
  readonly providerId: string;
  readonly kid: string;
}

/** A client key's certificate (F39), DER in base64, with what names it. Public data. */
export interface ClientKeyCertificateView {
  readonly slug: string;
  readonly kid: string;
  readonly der: string;
  readonly notAfter: Date;
}

/**
 * F39: the self-signed certificate of one of the provider's client keys, for a TENANT_ADMIN to upload where a provider wants a certificate rather than a key set URL (Entra
 * ID). The policy answers first. A key that is not published, a provider that does not use `private_key_jwt` and a key made before certificates are "not found".
 */
export class GetIdentityProviderClientKeyCertificate {
  constructor(
    private readonly providers: AgentIdentityProviderRepository,
    private readonly policy: IdentityProviderAdministrationPolicy,
  ) {}

  async execute(query: GetClientKeyCertificateQuery): Promise<Result<ClientKeyCertificateView, InsufficientRoleError | IdentityProviderNotFoundError | ClientKeyNotFoundError>> {
    const allowed = this.policy.check(query.actor);
    if (allowed.isErr()) return allowed;
    const found = await loadIdentityProvider(this.providers, query.providerId);
    if (found.isErr()) return found;
    const provider = found.unwrap();
    const certificate = provider.clientKeyCertificate(query.kid);
    if (certificate === undefined) return Err(new ClientKeyNotFoundError());
    return Ok({ slug: provider.slug, kid: query.kid, der: certificate.der, notAfter: certificate.notAfter });
  }
}

/**
 * The public keys an organization's provider fetches to verify Tasuke's client assertions (ADR-0046 §3): public and unauthenticated, read in the organization the URL names.
 * A provider that does not exist, is deleted or does not use `private_key_jwt` is "not found".
 */
export class GetIdentityProviderClientJwks {
  constructor(private readonly providers: Pick<AgentIdentityProviderRepository, 'findBySlugOf'>) {}

  /** `tenantId` is the organization the URL named, resolved by the caller (F49): read there only, never from the ambient stamp alone. */
  async execute(query: { readonly tenantId: TenantId; readonly provider: string }): Promise<Result<{ readonly keys: ReadonlyArray<Readonly<Record<string, string | readonly string[]>>> }, IdentityProviderNotFoundError>> {
    const found = await this.providers.findBySlugOf(query.tenantId, query.provider);
    const keys = found.isSome() ? found.unwrap().publishedClientKeys() : [];
    return keys.length === 0 ? Err(new IdentityProviderNotFoundError()) : Ok({ keys });
  }
}
