import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import { TenantIsolationError } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { AgentIdentityProvider, ProviderKind } from '../../domain/agent-identity-provider.js';
import type { ProviderManagement } from '../../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../../domain/agent-identity-provider.repository.js';
import { IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError } from '../../domain/identity-provider.errors.js';
import type { AgentIdentityProviderDoc } from './agent-identity-provider.schema.js';

const toAggregate = (doc: AgentIdentityProviderDoc): AgentIdentityProvider =>
  AgentIdentityProvider.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    slug: doc.slug,
    displayName: doc.displayName,
    managedBy: doc.managedBy as ProviderManagement,
    settings: { kind: ProviderKind.BRIDGE, issuer: doc.issuer, jwksUri: doc.jwksUri, ssoUrl: doc.ssoUrl, requireJti: doc.requireJti, maxTokenAgeSeconds: doc.maxTokenAgeSeconds },
    enabled: doc.enabled,
    createdAt: doc.createdAt,
    deletedAt: doc.deletedAt,
  });

const ORDER = { createdAt: 1, _id: 1 } as const;

export class MongoAgentIdentityProviderRepository implements AgentIdentityProviderRepository {
  constructor(
    private readonly providers: TenantScopedCollection<AgentIdentityProviderDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<AgentIdentityProvider>> {
    const doc = await this.providers.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findBySlug(slug: string): Promise<Option<AgentIdentityProvider>> {
    const doc = await this.providers.findOne({ slug });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async list(): Promise<AgentIdentityProvider[]> {
    return (await this.providers.find({ deleted: false }, { sort: ORDER })).map(toAggregate);
  }

  async findEnabled(): Promise<AgentIdentityProvider[]> {
    return (await this.providers.find({ deleted: false, enabled: true }, { sort: ORDER })).map(toAggregate);
  }

  async findEnabledOf(tenantId: TenantId): Promise<AgentIdentityProvider[]> {
    if (this.providers.tenantId() !== tenantId) throw new TenantIsolationError('The providers of another tenant than the work in progress cannot be read');
    return this.findEnabled();
  }

  async save(provider: AgentIdentityProvider): Promise<Result<void, ConcurrencyError | IdentityProviderSlugTakenError | IdentityProviderIssuerTakenError>> {
    const s = provider.toSnapshot();
    const document: Omit<AgentIdentityProviderDoc, 'version' | 'tenantId'> = {
      _id: toBinary(s.id),
      slug: s.slug,
      displayName: s.displayName,
      managedBy: s.managedBy,
      kind: s.settings.kind,
      issuer: s.settings.issuer,
      jwksUri: s.settings.jwksUri,
      ssoUrl: s.settings.ssoUrl,
      requireJti: s.settings.requireJti,
      maxTokenAgeSeconds: s.settings.maxTokenAgeSeconds,
      enabled: s.enabled,
      deleted: s.deletedAt !== null,
      holdsIssuer: provider.holdsIssuer(),
      deletedAt: s.deletedAt,
      createdAt: s.createdAt,
    };
    try {
      return await this.writer.saveAggregate(this.providers, provider, { aggregateType: 'AgentIdentityProvider', document });
    } catch (error) {
      // The writer rethrows violations of unique indexes other than `_id`: only this repository knows what they mean (the store already aborted the transaction).
      if (isDuplicateKeyOn(error, 'tenantId', 'slug')) return Err(new IdentityProviderSlugTakenError(s.slug));
      if (isDuplicateKeyOn(error, 'tenantId', 'issuer')) return Err(new IdentityProviderIssuerTakenError());
      throw error;
    }
  }
}
