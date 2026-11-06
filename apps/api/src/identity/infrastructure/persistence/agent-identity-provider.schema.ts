import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const AGENT_IDENTITY_PROVIDERS_COLLECTION = 'agent_identity_providers';

/** A key pair Tasuke generated for `private_key_jwt`: the public JWK as published, the private key SEALED (ADR-0046 §4). */
export interface ClientKeyDoc {
  kid: string;
  publicJwk: Record<string, string>;
  privateKey: string;
  createdAt: Date;
  /** The self-signed certificate (F39), public; `null` for a key made before certificates. */
  certificate: { der: string; notBefore: Date; notAfter: Date } | null;
  /** When a rotated key was published (F50); `null` for a provider's first key. */
  publishedAt?: Date | null;
  /** F71: when the key starts signing. Written on every key; typed as read: absent or null is a corrupt document (F76), never derived. */
  signsFrom?: Date | null;
}

/** The OIDC settings of an `OIDC` or `GOOGLE_WORKSPACE` provider. Secrets only sealed (`clientSecret`, `clientKeys[].privateKey`): never in the clear. */
export interface OidcProviderDoc {
  clientId: string;
  clientAuthMethod: string;
  /** Sealed; `null` with `private_key_jwt`. */
  clientSecret: string | null;
  /** The signing key first; empty with a client secret. */
  clientKeys: ClientKeyDoc[];
  redirectUris: string[];
  allowedDomains: string[];
  jit: { enabled: boolean; allowedDomains: string[] };
  authorizationEndpoint: string;
  tokenEndpoint: string;
  /** When the endpoints were last read from the discovery document (F41); absent or `null` on a document stored before: stale, read again at the next sign-in. */
  discoveredAt?: Date | null;
}

/** An agent identity provider of an organization (ADR-0046). Configuration, and for an OIDC provider its credentials SEALED (§4); nothing of a person. */
export interface AgentIdentityProviderDoc extends VersionedDoc {
  /** ADR-0030: the organization, stamped by the TenantScopedCollection. */
  tenantId: Binary;
  slug: string;
  displayName: string;
  managedBy: string;
  kind: string;
  issuer: string;
  jwksUri: string;
  ssoUrl: string | null;
  /** The token rules of a bridge; `null` for an OIDC provider (its ID tokens are bound to the sign-in attempt instead, §5). */
  requireJti: boolean | null;
  maxTokenAgeSeconds: number | null;
  /** Only for an OIDC or Google Workspace provider. */
  oidc: OidcProviderDoc | null;
  enabled: boolean;
  /** Mirrors `deletedAt !== null`: a partial index can test a boolean, not a null. */
  deleted: boolean;
  /** Mirrors `holdsIssuer()` (not deleted, not retired by the environment): what the unique issuer index covers. */
  holdsIssuer: boolean;
  deletedAt: Date | null;
  createdAt: Date;
  /** ADR-0102 §4.3: absent on providers stored before it existed (read as none). */
  accountManagementUrl?: string | null;
}

export const AgentIdentityProviderSchema = new Schema<AgentIdentityProviderDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    slug: { type: String, required: true },
    displayName: { type: String, required: true },
    managedBy: { type: String, required: true, enum: ['ENVIRONMENT', 'TENANT'] },
    kind: { type: String, required: true, enum: ['BRIDGE', 'OIDC', 'GOOGLE_WORKSPACE', 'GOOGLE'] },
    issuer: { type: String, required: true },
    jwksUri: { type: String, required: true },
    ssoUrl: { type: String, default: null },
    requireJti: { type: Boolean, default: null },
    maxTokenAgeSeconds: { type: Number, default: null },
    oidc: {
      type: new Schema<OidcProviderDoc>(
        {
          clientId: { type: String, required: true },
          clientAuthMethod: { type: String, required: true, enum: ['client_secret_basic', 'client_secret_post', 'private_key_jwt'] },
          clientSecret: { type: String, default: null },
          clientKeys: {
            type: [new Schema<ClientKeyDoc>({ kid: { type: String, required: true }, publicJwk: { type: Schema.Types.Mixed, required: true }, privateKey: { type: String, required: true }, createdAt: { type: Date, required: true }, certificate: { type: Schema.Types.Mixed, default: null }, publishedAt: { type: Date, default: null }, signsFrom: { type: Date, required: true } }, { _id: false })],
            default: [],
          },
          redirectUris: { type: [String], default: [] },
          allowedDomains: { type: [String], default: [] },
          jit: { type: new Schema({ enabled: { type: Boolean, required: true }, allowedDomains: { type: [String], default: [] } }, { _id: false }), required: true },
          authorizationEndpoint: { type: String, required: true },
          tokenEndpoint: { type: String, required: true },
          discoveredAt: { type: Date, default: null },
        },
        { _id: false },
      ),
      default: null,
    },
    enabled: { type: Boolean, required: true },
    deleted: { type: Boolean, required: true },
    holdsIssuer: { type: Boolean, required: true },
    deletedAt: { type: Date, default: null },
    createdAt: { type: Date, required: true },
    accountManagementUrl: { type: String, default: undefined },
  },
  { collection: AGENT_IDENTITY_PROVIDERS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030). The slug is the name agent identities are linked with: unique in the organization FOR EVER,
// deleted providers included (ADR-0046 §6), so an identity of a deleted provider can never be revived by a new one with its name. It also serves the reads of the tenant.
AgentIdentityProviderSchema.index({ tenantId: 1, slug: 1 }, { unique: true });
// One issuer per organization among the providers that hold one: the verification matches a token's `iss` with it (§7). A deleted provider frees it, and so does one
// the environment retired, so an entry renamed in AGENT_IDENTITY_PROVIDERS with the same issuer can take it at the next boot.
AgentIdentityProviderSchema.index({ tenantId: 1, issuer: 1 }, { unique: true, partialFilterExpression: { holdsIssuer: true } });
