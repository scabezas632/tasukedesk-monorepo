import { Schema } from 'mongoose';
import type { Connection, Model } from 'mongoose';
import type { Binary } from '../persistence/uuid-binary.js';

/**
 * The collections of the global directory (ADR-0030 §3), in the directory database. Each maps a key that is unique in the WHOLE installation to the
 * tenant that owns it, so a request can be resolved to its tenant before any tenant-scoped data is read. They hold ids and keys only: no name, no
 * e-mail, no secret (an API key is known by the hash of its secret).
 */
export const DIRECTORY_COLLECTIONS = {
  products: 'products',
  /** ADR-0116: a product group, by its id (the key its widget names, `group-key`). */
  productGroups: 'product_groups',
  customerIssuers: 'customer_issuers',
  apiKeys: 'api_keys',
  /** ADR-0131 §2: the personal access tokens of the agents, by the hash of their secret. */
  personalAccessTokens: 'personal_access_tokens',
  /** ADR-0173 §6: the keys of the monitoring tools, by the hash of their secret. */
  monitoringKeys: 'monitoring_keys',
  agentIdentities: 'agent_identities',
  /** Owned by the tenancy context (the `Tenant` aggregate, whose schema names its collection with this constant); the directory only asks whether one exists. */
  tenants: 'tenants',
  /** Owned by the identity context (ADR-0040, behind the tenant chokepoint; its schema names its collection with this constant); the directory only asks which tenant holds a refresh token. */
  agentSessions: 'agent_sessions',
} as const;

/** A product, by its id: its tenant and what the browser preflight of the widget asks (ADR-0044). */
export interface DirectoryProductDoc {
  _id: Binary;
  tenantId: Binary;
  active: boolean;
  allowedOrigins: string[];
}

/** A product group, by its id (ADR-0116 §1): its tenant and the origins its widget may be embedded in, which the browser preflight asks too (ADR-0044). */
export interface DirectoryProductGroupDoc {
  _id: Binary;
  tenantId: Binary;
  allowedOrigins: string[];
}

/** Who holds a customer issuer: a product or, since ADR-0116, a product group. */
export const ISSUER_OWNER_KINDS = ['PRODUCT', 'GROUP'] as const;
export type IssuerOwnerKind = (typeof ISSUER_OWNER_KINDS)[number];

/**
 * The issuer of the customer tokens of a product or a product group (ADR-0030 §6, ADR-0116 §1): unique in the whole installation, the key is the issuer itself,
 * so one issuer never belongs to two owners of any kind. A document stored before groups has a `productId` and no `ownerKind`: it is the product's (no migration).
 */
export interface CustomerIssuerDoc {
  _id: string;
  tenantId: Binary;
  ownerKind?: IssuerOwnerKind;
  /** Present when the owner is a product. */
  productId?: Binary;
  /** Present when the owner is a group. */
  groupId?: Binary;
}

/** An API key, by the SHA-256 hex of its secret (never the secret). */
export interface DirectoryApiKeyDoc {
  _id: string;
  tenantId: Binary;
  apiKeyId: Binary;
}

/** A personal access token, by the SHA-256 hex of its secret (never the secret). */
export interface DirectoryPersonalAccessTokenDoc {
  _id: string;
  tenantId: Binary;
  personalAccessTokenId: Binary;
}

/** A key of a monitoring tool, by the SHA-256 hex of its secret (never the secret). A connection has one entry per key it ever had. */
export interface DirectoryMonitoringKeyDoc {
  _id: string;
  tenantId: Binary;
  connectionId: Binary;
}

/** An identity of an agent at a provider. Unique per tenant (Q1): the key embeds the tenant, so one account may be a separate agent in several tenants. */
export interface AgentIdentityDoc {
  _id: string;
  tenantId: Binary;
  agentId: Binary;
  provider: string;
  /** Opaque, possibly personal: kept here and in the agent only, never in an event or a log. */
  subject: string;
}

const DirectoryProductSchema = new Schema<DirectoryProductDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    active: { type: Boolean, required: true },
    allowedOrigins: { type: [String], required: true },
  },
  { collection: DIRECTORY_COLLECTIONS.products, versionKey: false, timestamps: false },
);
// ADR-0044: the preflight of a browser asks whether ANY active product allows an origin; it cannot name a product, nor a tenant.
DirectoryProductSchema.index({ allowedOrigins: 1, active: 1 });

const DirectoryProductGroupSchema = new Schema<DirectoryProductGroupDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    allowedOrigins: { type: [String], required: true },
  },
  { collection: DIRECTORY_COLLECTIONS.productGroups, versionKey: false, timestamps: false },
);
// ADR-0044 for groups: the preflight asks whether ANY group allows an origin, as it asks of the products.
DirectoryProductGroupSchema.index({ allowedOrigins: 1 });

const CustomerIssuerSchema = new Schema<CustomerIssuerDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    ownerKind: { type: String, enum: ISSUER_OWNER_KINDS, required: false },
    productId: { type: Schema.Types.UUID, required: false },
    groupId: { type: Schema.Types.UUID, required: false },
  },
  { collection: DIRECTORY_COLLECTIONS.customerIssuers, versionKey: false, timestamps: false },
);
// The issuers a product or a group no longer uses are removed by owner.
CustomerIssuerSchema.index({ productId: 1 });
CustomerIssuerSchema.index({ groupId: 1 }, { sparse: true });

const DirectoryApiKeySchema = new Schema<DirectoryApiKeyDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    apiKeyId: { type: Schema.Types.UUID, required: true },
  },
  { collection: DIRECTORY_COLLECTIONS.apiKeys, versionKey: false, timestamps: false },
);

const DirectoryPersonalAccessTokenSchema = new Schema<DirectoryPersonalAccessTokenDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    personalAccessTokenId: { type: Schema.Types.UUID, required: true },
  },
  { collection: DIRECTORY_COLLECTIONS.personalAccessTokens, versionKey: false, timestamps: false },
);

const DirectoryMonitoringKeySchema = new Schema<DirectoryMonitoringKeyDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    connectionId: { type: Schema.Types.UUID, required: true },
  },
  { collection: DIRECTORY_COLLECTIONS.monitoringKeys, versionKey: false, timestamps: false },
);

const AgentIdentitySchema = new Schema<AgentIdentityDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    agentId: { type: Schema.Types.UUID, required: true },
    provider: { type: String, required: true },
    subject: { type: String, required: true },
  },
  { collection: DIRECTORY_COLLECTIONS.agentIdentities, versionKey: false, timestamps: false },
);
// The identities of an agent are replaced by agent. No index by account (provider, subject): the tenant of a sign-in is never inferred from the provider (Q1,
// ADR-0046 §7), so nothing asks which tenants know an account.
AgentIdentitySchema.index({ agentId: 1 });

export interface DirectoryModels {
  readonly products: Model<DirectoryProductDoc>;
  readonly productGroups: Model<DirectoryProductGroupDoc>;
  readonly customerIssuers: Model<CustomerIssuerDoc>;
  readonly apiKeys: Model<DirectoryApiKeyDoc>;
  readonly personalAccessTokens: Model<DirectoryPersonalAccessTokenDoc>;
  readonly monitoringKeys: Model<DirectoryMonitoringKeyDoc>;
  readonly agentIdentities: Model<AgentIdentityDoc>;
}

/** The models of the directory on the directory connection, registered once per connection (a second call reuses them). */
export function directoryModelsOf(directory: Connection): DirectoryModels {
  const model = <T>(name: string, schema: Schema<T>): Model<T> => (directory.models[name] as Model<T> | undefined) ?? directory.model<T>(name, schema);
  return {
    products: model('DirectoryProduct', DirectoryProductSchema),
    productGroups: model('DirectoryProductGroup', DirectoryProductGroupSchema),
    customerIssuers: model('DirectoryCustomerIssuer', CustomerIssuerSchema),
    apiKeys: model('DirectoryApiKey', DirectoryApiKeySchema),
    personalAccessTokens: model('DirectoryPersonalAccessToken', DirectoryPersonalAccessTokenSchema),
    monitoringKeys: model('DirectoryMonitoringKey', DirectoryMonitoringKeySchema),
    agentIdentities: model('DirectoryAgentIdentity', AgentIdentitySchema),
  };
}
