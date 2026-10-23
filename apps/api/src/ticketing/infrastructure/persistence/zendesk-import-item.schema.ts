import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const ZENDESK_IMPORT_ITEMS_COLLECTION = 'zendesk_import_items';
/** The pending items of a run in order of creation (ADR-0079 §4), and the report filtered by outcome (§5): one index ends in the order of both. */
export const ZENDESK_IMPORT_ITEM_ORDER_INDEX_KEY = { tenantId: 1, runId: 1, outcome: 1, createdAt: 1, zendeskId: 1 } as const;
/** Every item of a run in order of creation (the report, the panel's table without a filter). */
export const ZENDESK_IMPORT_ITEM_LIST_INDEX_KEY = { tenantId: 1, runId: 1, createdAt: 1, zendeskId: 1 } as const;
/** One item per run and Zendesk id: a page read again stores nothing twice. */
export const ZENDESK_IMPORT_ITEM_UNIQUE_INDEX_KEY = { tenantId: 1, runId: 1, zendeskId: 1 } as const;

interface SkippedAttachmentDoc {
  commentId: string;
  fileName: string;
  reason: string;
}

/**
 * One ticket of the export in one run (ADR-0079 §4): its Zendesk id (decimal digits zero-padded to 20, so it sorts as the number and keeps every digit), creation time and status, and once handled its outcome
 * with the report's facts. The names of the files that were not imported are the only personal field and live apart under `pii` (ADR-0078 §8).
 * `_id` is the driver's: an item is addressed by its run and Zendesk id, never by its own id.
 */
export interface ZendeskImportItemDoc {
  tenantId: Binary;
  runId: Binary;
  zendeskId: string;
  createdAt: Date;
  zendeskStatus: string;
  onlyIfImported: boolean;
  outcome: string;
  number?: string;
  comments?: number;
  reason?: string;
  field?: string;
  error?: string;
  sideConversations?: number;
  pii: { attachmentsSkipped: SkippedAttachmentDoc[] };
}

export const ZendeskImportItemSchema = new Schema<ZendeskImportItemDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    runId: { type: Schema.Types.UUID, required: true },
    zendeskId: { type: String, required: true },
    createdAt: { type: Date, required: true },
    zendeskStatus: { type: String, required: true },
    onlyIfImported: { type: Boolean, required: true },
    outcome: { type: String, required: true },
    number: { type: String, required: false },
    comments: { type: Number, required: false },
    reason: { type: String, required: false },
    field: { type: String, required: false },
    error: { type: String, required: false },
    sideConversations: { type: Number, required: false },
    pii: new Schema({ attachmentsSkipped: { type: [new Schema({ commentId: String, fileName: String, reason: String }, { _id: false })], default: [] } }, { _id: false }),
  },
  { collection: ZENDESK_IMPORT_ITEMS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
ZendeskImportItemSchema.index(ZENDESK_IMPORT_ITEM_ORDER_INDEX_KEY);
ZendeskImportItemSchema.index(ZENDESK_IMPORT_ITEM_LIST_INDEX_KEY);
ZendeskImportItemSchema.index(ZENDESK_IMPORT_ITEM_UNIQUE_INDEX_KEY, { unique: true });
