import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const ZENDESK_IMPORT_CONNECTIONS_COLLECTION = 'zendesk_import_connections';
/** ADR-0079 §2: one Zendesk connection per organization. */
export const ZENDESK_IMPORT_CONNECTION_INDEX_KEY = { tenantId: 1 } as const;

/**
 * The Zendesk connection of an organization (ADR-0079 §2). A new collection: nothing existing changes shape. The token is only ever the SEALED value
 * (`zendesk-import:<organization>`, ADR-0046 §4); every credential is null once disconnected.
 */
export interface ZendeskImportConnectionDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  subdomain: string | null;
  /** The address of the Zendesk administrator whose token it is: never a customer's. */
  email: string | null;
  /** Sealed: never the plaintext. */
  token: string | null;
  requestsPerMinute: number;
  connectedAt: Date | null;
  connectedBy: Binary | null;
  lastTest: { at: Date; outcome: string } | null;
}

export const ZendeskImportConnectionSchema = new Schema<ZendeskImportConnectionDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    subdomain: { type: String, default: null },
    email: { type: String, default: null },
    token: { type: String, default: null },
    requestsPerMinute: { type: Number, required: true },
    connectedAt: { type: Date, default: null },
    connectedBy: { type: Schema.Types.UUID, default: null },
    lastTest: { type: new Schema({ at: { type: Date, required: true }, outcome: { type: String, required: true } }, { _id: false }), default: null },
  },
  { collection: ZENDESK_IMPORT_CONNECTIONS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
// The organization's connection is read by its tenant: the unique index serves it and settles two first connections at once.
ZendeskImportConnectionSchema.index(ZENDESK_IMPORT_CONNECTION_INDEX_KEY, { unique: true, name: 'zendesk_import_connections_one_per_tenant' });
