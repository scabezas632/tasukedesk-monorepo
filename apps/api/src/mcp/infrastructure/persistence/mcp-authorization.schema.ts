import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

/** In the directory database (ADR-0030 §3), like the sign-in attempts: the panel's calls name no organization, the transaction does. */
export const MCP_AUTHORIZATION_TRANSACTIONS_COLLECTION = 'mcp_authorization_transactions';
/** Among each organization's collections (the token endpoint is reached at the organization's host). */
export const MCP_AUTHORIZATION_CODES_COLLECTION = 'mcp_authorization_codes';
/** A used code is kept a day past its expiry, so a late second presentation still revokes what it issued (ADR-0103 §4); then the TTL index drops it. */
export const MCP_AUTHORIZATION_CODE_RETENTION_SECONDS = 86_400;

interface IdentityDoc {
  agentId: Binary;
  provider: string;
  /** Opaque, possibly personal: never logged. */
  subject: string;
}

/**
 * An MCP authorization in progress (ADR-0103 §2). `_id` is the SHA-256 of its reference: the reference, which travels in the browser's URL, is never stored, nor
 * the CSRF token of its consent (a digest). Nothing personal until a sign-in binds an identity. The TTL index drops it once it expired; deciding deletes it.
 */
export interface McpAuthorizationTransactionDoc {
  _id: string;
  tenantId: Binary;
  clientId: string;
  mcpClient: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  scopes: string[];
  resource: string;
  issuer: string;
  createdAt: Date;
  expiresAt: Date;
  /** The SHA-256 of the browser binding cookie (never the value). Optional only for the reader: every transaction written now has one. */
  browserHash?: string;
  identity?: IdentityDoc | null;
  csrfHash?: string | null;
}

const IdentitySchema = new Schema<IdentityDoc>(
  { agentId: { type: Schema.Types.UUID, required: true }, provider: { type: String, required: true }, subject: { type: String, required: true } },
  { _id: false },
);

export const McpAuthorizationTransactionSchema = new Schema<McpAuthorizationTransactionDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    clientId: { type: String, required: true },
    mcpClient: { type: String, required: true },
    redirectUri: { type: String, required: true },
    codeChallenge: { type: String, required: true },
    state: { type: String, required: true },
    scopes: { type: [String], required: true },
    resource: { type: String, required: true },
    issuer: { type: String, required: true },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    browserHash: { type: String, required: false },
    identity: { type: IdentitySchema, required: false },
    csrfHash: { type: String, required: false },
  },
  { collection: MCP_AUTHORIZATION_TRANSACTIONS_COLLECTION, versionKey: false, timestamps: false },
);
McpAuthorizationTransactionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/** An authorization code (ADR-0103 §4): `_id` is its SHA-256; single use (`usedAt`), bound to the client, the redirect URI, the challenge and the resource. */
export interface McpAuthorizationCodeDoc {
  _id: string;
  tenantId: Binary;
  clientId: string;
  mcpClient: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  scopes: string[];
  identity: IdentityDoc;
  createdAt: Date;
  expiresAt: Date;
  usedAt: Date | null;
  /** When it was presented again after its redemption (optional for codes written before): the redemption that records its grant revokes it then. */
  presentedAgainAt?: Date | null;
  /** The grant its redemption issued: a second presentation revokes it. */
  grantId: Binary | null;
}

export const McpAuthorizationCodeSchema = new Schema<McpAuthorizationCodeDoc>(
  {
    _id: { type: String, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    clientId: { type: String, required: true },
    mcpClient: { type: String, required: true },
    redirectUri: { type: String, required: true },
    codeChallenge: { type: String, required: true },
    resource: { type: String, required: true },
    scopes: { type: [String], required: true },
    identity: { type: IdentitySchema, required: true },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
    presentedAgainAt: { type: Date, default: null },
    grantId: { type: Schema.Types.UUID, default: null },
  },
  { collection: MCP_AUTHORIZATION_CODES_COLLECTION, versionKey: false, timestamps: false },
);
McpAuthorizationCodeSchema.index({ tenantId: 1, _id: 1 });
McpAuthorizationCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: MCP_AUTHORIZATION_CODE_RETENTION_SECONDS });
