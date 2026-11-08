import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const MCP_SIGNING_KEY_RINGS_COLLECTION = 'mcp_signing_key_rings';
/** ADR-0103 §3: one MCP key ring per organization. */
export const MCP_SIGNING_KEY_RING_INDEX_KEY = { tenantId: 1 } as const;

export interface McpSigningKeyDoc {
  kid: string;
  publicJwk: Record<string, string>;
  /** Sealed (`mcp:<organization>:signing-key:<kid>`, ADR-0046 §4): never the plaintext. */
  privateKey: string;
  createdAt: Date;
  signsFrom: Date;
}

/** The MCP key ring of an organization (ADR-0103 §3, Firma). A new collection: nothing existing changes shape. Keys newest first. */
export interface McpSigningKeyRingDoc {
  _id: Binary;
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  version: number;
  keys: McpSigningKeyDoc[];
}

const McpSigningKeySchema = new Schema<McpSigningKeyDoc>(
  {
    kid: { type: String, required: true },
    publicJwk: { type: Schema.Types.Mixed, required: true },
    privateKey: { type: String, required: true },
    createdAt: { type: Date, required: true },
    signsFrom: { type: Date, required: true },
  },
  { _id: false },
);

export const McpSigningKeyRingSchema = new Schema<McpSigningKeyRingDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    keys: { type: [McpSigningKeySchema], required: true },
  },
  { collection: MCP_SIGNING_KEY_RINGS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
// The organization's ring is read by its tenant: the unique index serves it and settles two first rings created at once.
McpSigningKeyRingSchema.index(MCP_SIGNING_KEY_RING_INDEX_KEY, { unique: true, name: 'mcp_signing_key_rings_one_per_tenant' });
