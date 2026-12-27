import type { Option } from '../../kernel/result.js';
import type { TenantId } from '../../kernel/tenant-id.js';
import type { TenantLocationDirectory } from '../persistence/tenant-models.js';

/** What the directory keeps of a product: its tenant (the context's), whether it takes customers, the widget's origins (ADR-0044) and its customer issuer. */
export interface DirectoryProductEntry {
  readonly productId: string;
  readonly active: boolean;
  readonly allowedOrigins: readonly string[];
  /** `null`: the product configured no customer identity. */
  readonly issuer: string | null;
}

/** What the directory keeps of a product group (ADR-0116 §1): its tenant (the context's), the origins of its widget (ADR-0044) and its customer issuer. */
export interface DirectoryProductGroupEntry {
  readonly groupId: string;
  readonly allowedOrigins: readonly string[];
  /** `null`: the group configured no customer identity. */
  readonly issuer: string | null;
}

/**
 * `ISSUER_TAKEN`: another owner, a product or a group of any tenant, already holds the customer issuer (ADR-0030 §6, ADR-0116 §1). The issuer's owner is checked
 * before any write, so nothing was written; only an issuer taken by a concurrent writer between that check and its own write is refused after the owner's entry
 * was written, which the caller's unit of work rolls back (it must roll back on this answer).
 */
export type IssuerRecording = 'RECORDED' | 'ISSUER_TAKEN';

export interface DirectoryApiKeyEntry {
  readonly apiKeyId: string;
  /** SHA-256 hex of the secret: the directory never sees the key itself. */
  readonly secretHash: string;
}

export interface DirectoryPersonalAccessTokenEntry {
  readonly personalAccessTokenId: string;
  /** SHA-256 hex of the secret: the directory never sees the token itself. */
  readonly secretHash: string;
}

export interface DirectoryMonitoringKeyEntry {
  readonly connectionId: string;
  /** SHA-256 hex of the secret: the directory never sees the key itself. */
  readonly secretHash: string;
}

/**
 * `IDENTITY_TAKEN`: another agent of the tenant holds an identity at `provider` (never the subject). Every owner is checked before any write, so nothing was
 * written; only an identity taken by a concurrent writer between that check and its own write is refused after earlier writes ran, which the caller's unit of
 * work rolls back (it must roll back on this answer).
 */
export type AgentIdentitiesRecording = { readonly kind: 'RECORDED' } | { readonly kind: 'IDENTITY_TAKEN'; readonly provider: string };

export interface DirectoryAgentIdentities {
  readonly agentId: string;
  /** Every identity the agent holds now: the directory keeps exactly these. */
  readonly identities: ReadonlyArray<{ readonly provider: string; readonly subject: string }>;
}

/** The status of a tenant as the directory reads it (the tenancy context's `TenantStatus`, which the directory does not import): only an ACTIVE one is worked in (Q4). */
export type DirectoryTenantStatus = 'ACTIVE' | 'SUSPENDED';

/**
 * The questions asked before any tenant is known (ADR-0030 §3): which tenant a key that arrived with a request belongs to. `None` for a key the
 * directory does not know: the guards answer it with their usual generic failure, so no tenant can be told from another by asking.
 */
export interface TenantDirectoryReader {
  tenantOfProduct(productId: string): Promise<Option<TenantId>>;
  /** ADR-0116 §2: the tenant of the group a `group-key` names. */
  tenantOfGroup(groupId: string): Promise<Option<TenantId>>;
  tenantOfApiKey(secretHash: string): Promise<Option<TenantId>>;
  /** ADR-0131 §2: the tenant of a personal access token by the hash of its secret, in a collection of its own (a hash of an API key never answers for a token). */
  tenantOfPersonalAccessToken(secretHash: string): Promise<Option<TenantId>>;
  /** ADR-0173 §6: the tenant of the key of a monitoring tool by the hash of its secret, in a collection of its own. */
  tenantOfMonitoringKey(secretHash: string): Promise<Option<TenantId>>;
  /**
   * The status of the tenant with this id (an agent token or a sign-in attempt names one, F17), or `None` when there is none. Any status but `ACTIVE`, stored or
   * not yet known to this code, is `SUSPENDED`: it fails closed.
   */
  statusOfTenant(tenantId: TenantId): Promise<Option<DirectoryTenantStatus>>;
  /** The tenant of the panel session whose current or retired refresh token hashes to `tokenHash` (ADR-0040). */
  tenantOfSessionToken(tokenHash: string): Promise<Option<TenantId>>;
  /** The tenant whose slug is exactly `slug`: the organization a sign-in names (ADR-0046 §8). */
  tenantOfSlug(slug: string): Promise<Option<TenantId>>;
}

/** An organization as anyone may learn it by its slug (S9): the tenant, the slug and the name its panel shows. Nothing else of it. */
export interface DirectoryOrganization {
  readonly tenantId: TenantId;
  readonly slug: string;
  readonly name: string;
}

/** S9: the organization of a panel subdomain. Only an ACTIVE one: a suspended organization is never found by its slug, so nobody learns it is suspended. */
export interface OrganizationDirectory {
  activeOrganizationOfSlug(slug: string): Promise<Option<DirectoryOrganization>>;
}

/** ADR-0044: the preflight of a browser names no product and no tenant, so it can only ask whether ANY active product of an ACTIVE organization allows an origin: a yes or a no. */
export interface OriginDirectory {
  /** `origin` is already normalized (`normalizeOrigin`). */
  anyActiveProductAllows(origin: string): Promise<boolean>;
}

/** ADR-0116, ADR-0044: the same question of the product groups, whose widget has origins of its own. A group has no active flag: every one counts. */
export interface GroupOriginDirectory {
  /** `origin` is already normalized (`normalizeOrigin`). */
  anyGroupAllows(origin: string): Promise<boolean>;
}

/**
 * The writes of the directory, always in the tenant of the work in progress (the `TenantContext`: never an argument) and joining the unit of work of
 * the aggregate they describe, so an entry exists exactly when its aggregate does. An entry of another tenant is never taken over: that throws.
 */
export interface DirectoryWriter {
  recordProduct(entry: DirectoryProductEntry): Promise<IssuerRecording>;
  /** ADR-0116 §1: a group and its customer issuer, unique among the issuers of every product and group. */
  recordGroup(entry: DirectoryProductGroupEntry): Promise<IssuerRecording>;
  recordApiKey(entry: DirectoryApiKeyEntry): Promise<void>;
  /** ADR-0131 §2: a personal access token by the hash of its secret. A revoked token keeps its entry, as a revoked API key does: the token itself says it is revoked. */
  recordPersonalAccessToken(entry: DirectoryPersonalAccessTokenEntry): Promise<void>;
  /** ADR-0173 §6: a key of a monitoring tool by the hash of its secret. A key that no longer works keeps its entry: its connection says so. */
  recordMonitoringKey(entry: DirectoryMonitoringKeyEntry): Promise<void>;
  recordAgentIdentities(entry: DirectoryAgentIdentities): Promise<AgentIdentitiesRecording>;
  /** ADR-0115 §3: a deleted product leaves the directory, with its customer issuer (free again). Only an entry of this tenant; forgetting what is not there is fine. */
  forgetProduct(productId: string): Promise<void>;
  /** ADR-0115 §3: the keys of a deleted product, by the hash of their secret. Only entries of this tenant. */
  forgetApiKeys(secretHashes: readonly string[]): Promise<void>;
  /** A deleted group leaves the directory, with its customer issuer (free again). Only an entry of this tenant; forgetting what is not there is fine. */
  forgetGroup(groupId: string): Promise<void>;
}

/** `TenantLocationDirectory`: where each tenant's data lives (ADR-0030 §2), kept in its document of the `tenants` collection; `TenantModels` asks it. */
export interface GlobalDirectory extends TenantDirectoryReader, OrganizationDirectory, OriginDirectory, GroupOriginDirectory, DirectoryWriter, TenantLocationDirectory {}
