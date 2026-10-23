import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const ZENDESK_IMPORT_SETUPS_COLLECTION = 'zendesk_import_setups';
/** ADR-0079 §3: one setup of the Zendesk import per organization. */
export const ZENDESK_IMPORT_SETUP_INDEX_KEY = { tenantId: 1 } as const;

/**
 * The setup of the Zendesk import of an organization (ADR-0079 §3). A new collection: nothing existing changes shape. The mapping is kept as lists keyed by
 * the Zendesk id (decimal digits) with Tasuke ids as BSON UUIDs; the only address is the organization's own support mailbox.
 */
export interface ZendeskImportSetupDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  brands: { zendeskId: string; productId: Binary; mailboxAddress: string }[];
  groups: { zendeskId: string; teamId: Binary }[];
  customStatuses: { zendeskId: string; statusId: Binary }[];
  priorities: Record<string, string>;
  updatedAt: Date;
  updatedBy: Binary | null;
  finishedAt: Date | null;
}

export const ZendeskImportSetupSchema = new Schema<ZendeskImportSetupDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    brands: { type: [new Schema({ zendeskId: { type: String, required: true }, productId: { type: Schema.Types.UUID, required: true }, mailboxAddress: { type: String, required: true } }, { _id: false })], default: [] },
    groups: { type: [new Schema({ zendeskId: { type: String, required: true }, teamId: { type: Schema.Types.UUID, required: true } }, { _id: false })], default: [] },
    customStatuses: { type: [new Schema({ zendeskId: { type: String, required: true }, statusId: { type: Schema.Types.UUID, required: true } }, { _id: false })], default: [] },
    priorities: { type: Schema.Types.Mixed, default: {} },
    updatedAt: { type: Date, required: true },
    updatedBy: { type: Schema.Types.UUID, default: null },
    finishedAt: { type: Date, default: null },
  },
  { collection: ZENDESK_IMPORT_SETUPS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
// The organization's setup is read by its tenant: the unique index serves it and settles two first saves at once.
ZendeskImportSetupSchema.index(ZENDESK_IMPORT_SETUP_INDEX_KEY, { unique: true, name: 'zendesk_import_setups_one_per_tenant' });
