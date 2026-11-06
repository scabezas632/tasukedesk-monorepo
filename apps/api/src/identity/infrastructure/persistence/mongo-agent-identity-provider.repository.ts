import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import { TenantIsolationError } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/application/secret-sealer.js';
import { AgentIdentityProvider, isOidcKind, ProviderKind } from '../../domain/agent-identity-provider.js';
import type { ProviderManagement, ProviderSettings } from '../../domain/agent-identity-provider.js';
import { ClientAuthMethod } from '../../domain/oidc-settings.js';
import type { ClientCredentials, ClientSecretMethod } from '../../domain/oidc-settings.js';
import type { AgentIdentityProviderRepository } from '../../domain/agent-identity-provider.repository.js';
import { IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError } from '../../domain/identity-provider.errors.js';
import type { AgentIdentityProviderDoc, OidcProviderDoc } from './agent-identity-provider.schema.js';

/**
 * A stored document the writer could never have made (F44): a fault of the storage, never read with made-up values. Thrown like the neighbouring mappers do (the read
 * fails, the request is a 500); the message names the slug only (configuration), never a URL or a secret.
 */
const corrupt = (doc: AgentIdentityProviderDoc, what: string): Error => new Error(`The stored identity provider ${doc.slug} is corrupt: ${what}`);

function credentialsOf(doc: AgentIdentityProviderDoc, oidc: OidcProviderDoc): ClientCredentials {
  if (oidc.clientAuthMethod === ClientAuthMethod.PRIVATE_KEY_JWT) {
    return {
      method: ClientAuthMethod.PRIVATE_KEY_JWT,
      keys: oidc.clientKeys.map((key) => {
        // F76: written on every key as it is published (F71). Never derived: another start could make another key sign.
        if (!(key.signsFrom instanceof Date)) throw corrupt(doc, 'a client key without when it signs from');
        return {
          kid: key.kid, publicJwk: { ...key.publicJwk }, privateKey: key.privateKey as SealedSecret, createdAt: key.createdAt, signsFrom: key.signsFrom,
          ...(key.certificate === null || key.certificate === undefined ? {} : { certificate: { der: key.certificate.der, notBefore: key.certificate.notBefore, notAfter: key.certificate.notAfter } }),
          ...(key.publishedAt === null || key.publishedAt === undefined ? {} : { publishedAt: key.publishedAt }),
        };
      }),
    };
  }
  if (oidc.clientSecret === null) throw new Error('The stored identity provider is corrupt: a client secret method without a secret'); // a bug of the writer: never made up
  return { method: oidc.clientAuthMethod as ClientSecretMethod, secret: oidc.clientSecret as SealedSecret };
}

function settingsOf(doc: AgentIdentityProviderDoc): ProviderSettings {
  if (doc.kind === ProviderKind.BRIDGE) {
    // Fail closed: a bridge without its token rules is not given defaults (they decide what the token exchange lets in).
    if (typeof doc.requireJti !== 'boolean' || typeof doc.maxTokenAgeSeconds !== 'number') throw corrupt(doc, 'a bridge without its token rules');
    return { kind: ProviderKind.BRIDGE, issuer: doc.issuer, jwksUri: doc.jwksUri, ssoUrl: doc.ssoUrl, requireJti: doc.requireJti, maxTokenAgeSeconds: doc.maxTokenAgeSeconds };
  }
  if (!isOidcKind(doc.kind)) throw corrupt(doc, 'a kind the model does not have');
  // Never a bridge with default token rules: that would let an OIDC provider's tokens into the token exchange.
  if (doc.oidc === null || doc.oidc === undefined) throw corrupt(doc, 'an OIDC kind without its OIDC settings');
  const { oidc } = doc;
  return {
    kind: doc.kind,
    issuer: doc.issuer,
    jwksUri: doc.jwksUri,
    clientId: oidc.clientId,
    credentials: credentialsOf(doc, oidc),
    redirectUris: [...oidc.redirectUris],
    allowedDomains: [...oidc.allowedDomains],
    jit: { enabled: oidc.jit.enabled, allowedDomains: [...oidc.jit.allowedDomains] },
    authorizationEndpoint: oidc.authorizationEndpoint,
    tokenEndpoint: oidc.tokenEndpoint,
    discoveredAt: oidc.discoveredAt ?? null, // unknown: stale, so the next sign-in reads the document again (F41)
  };
}

function settingsDoc(settings: ProviderSettings): Pick<AgentIdentityProviderDoc, 'kind' | 'issuer' | 'jwksUri' | 'ssoUrl' | 'requireJti' | 'maxTokenAgeSeconds' | 'oidc'> {
  if (settings.kind === ProviderKind.BRIDGE) {
    const { kind, issuer, jwksUri, ssoUrl, requireJti, maxTokenAgeSeconds } = settings;
    return { kind, issuer, jwksUri, ssoUrl, requireJti, maxTokenAgeSeconds, oidc: null };
  }
  const { credentials } = settings;
  return {
    kind: settings.kind,
    issuer: settings.issuer,
    jwksUri: settings.jwksUri,
    ssoUrl: null,
    requireJti: null,
    maxTokenAgeSeconds: null,
    oidc: {
      clientId: settings.clientId,
      clientAuthMethod: credentials.method,
      clientSecret: credentials.method === ClientAuthMethod.PRIVATE_KEY_JWT ? null : credentials.secret,
      clientKeys: credentials.method === ClientAuthMethod.PRIVATE_KEY_JWT ? credentials.keys.map((key) => ({ kid: key.kid, publicJwk: { ...key.publicJwk }, privateKey: key.privateKey, createdAt: key.createdAt, certificate: key.certificate === undefined ? null : { ...key.certificate }, publishedAt: key.publishedAt ?? null, signsFrom: key.signsFrom })) : [],
      redirectUris: [...settings.redirectUris],
      allowedDomains: [...settings.allowedDomains],
      jit: { enabled: settings.jit.enabled, allowedDomains: [...settings.jit.allowedDomains] },
      authorizationEndpoint: settings.authorizationEndpoint,
      tokenEndpoint: settings.tokenEndpoint,
      discoveredAt: settings.discoveredAt,
    },
  };
}

const toAggregate = (doc: AgentIdentityProviderDoc): AgentIdentityProvider =>
  AgentIdentityProvider.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    slug: doc.slug,
    displayName: doc.displayName,
    managedBy: doc.managedBy as ProviderManagement,
    settings: settingsOf(doc),
    enabled: doc.enabled,
    createdAt: doc.createdAt,
    deletedAt: doc.deletedAt,
    accountManagementUrl: doc.accountManagementUrl ?? null,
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

  async findBySlugOf(tenantId: TenantId, slug: string): Promise<Option<AgentIdentityProvider>> {
    if (this.providers.tenantId() !== tenantId) throw new TenantIsolationError('A provider of another tenant than the work in progress cannot be read');
    return this.findBySlug(slug);
  }

  async save(provider: AgentIdentityProvider): Promise<Result<void, ConcurrencyError | IdentityProviderSlugTakenError | IdentityProviderIssuerTakenError>> {
    const s = provider.toSnapshot();
    const document: Omit<AgentIdentityProviderDoc, 'version' | 'tenantId'> = {
      _id: toBinary(s.id),
      slug: s.slug,
      displayName: s.displayName,
      managedBy: s.managedBy,
      ...settingsDoc(s.settings),
      enabled: s.enabled,
      deleted: s.deletedAt !== null,
      holdsIssuer: provider.holdsIssuer(),
      deletedAt: s.deletedAt,
      createdAt: s.createdAt,
      accountManagementUrl: s.accountManagementUrl ?? null,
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
