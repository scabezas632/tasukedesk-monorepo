import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const CANNED_RESPONSES_COLLECTION = 'canned_responses';

/**
 * One quick reply (ADR-0080). A new collection: nothing existing changes shape. `ownerId` is the owner of the scope (the product itself, the team or the
 * agent), so one index serves the three scopes; `titleKey` is the title as the uniqueness compares it (`cannedResponseTitleKey`).
 */
export interface CannedResponseDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  scope: 'PRODUCT' | 'TEAM' | 'PERSONAL';
  ownerId: Binary;
  usage: 'ANY' | 'INTERNAL_ONLY';
  title: string;
  titleKey: string;
  shortcut: string | null;
  topicIds: Binary[];
  text: string;
  /**
   * ADR-0087 §1: the text is markdown of the subset. Written on every save; a reply stored before has none, and the migration
   * `2026-10-30-002-quick-replies-markdown` escapes its plain text into markdown once and sets it, so nothing is ever escaped twice.
   */
  textFormat?: 'MARKDOWN';
  /** Its own files (ADR-0080 §7): ids and sizes only; each one's name and facts are a `canned_response_attachments` row. */
  attachments: { id: Binary; size: number }[];
  status: 'ACTIVE' | 'ARCHIVED';
  createdAt: Date;
  updatedAt: Date;
}

export const CannedResponseSchema = new Schema<CannedResponseDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    productId: { type: Schema.Types.UUID, required: true },
    scope: { type: String, required: true },
    ownerId: { type: Schema.Types.UUID, required: true },
    usage: { type: String, required: true },
    title: { type: String, required: true },
    titleKey: { type: String, required: true },
    shortcut: { type: String, default: null },
    topicIds: { type: [{ type: Schema.Types.UUID }], default: [] },
    text: { type: String, default: '' }, // empty when files go alone (ADR-0049 §7)
    textFormat: { type: String },
    attachments: { type: [{ _id: false, id: { type: Schema.Types.UUID, required: true }, size: { type: Number, required: true } }], default: [] },
    status: { type: String, required: true },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: CANNED_RESPONSES_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030).
// ADR-0080 §6: a title and a shortcut are unique per owner among the ACTIVE replies. Unique and PARTIAL, so an archived reply frees them, and a reply without
// a shortcut (null) is not indexed by the second one. They decide the race a read-then-write check cannot: the loser fails with a duplicate key.
export const TITLE_INDEX_KEY = { tenantId: 1, productId: 1, scope: 1, ownerId: 1, titleKey: 1 } as const;
export const SHORTCUT_INDEX_KEY = { tenantId: 1, productId: 1, scope: 1, ownerId: 1, shortcut: 1 } as const;
CannedResponseSchema.index(TITLE_INDEX_KEY, { unique: true, partialFilterExpression: { status: 'ACTIVE' } });
CannedResponseSchema.index(SHORTCUT_INDEX_KEY, { unique: true, partialFilterExpression: { status: 'ACTIVE', shortcut: { $type: 'string' } } });
// The replies of one owner, archived ones included: the count of the limits (ADR-0080 §6) and, later, the pages of a list (newest first).
CannedResponseSchema.index({ tenantId: 1, productId: 1, scope: 1, ownerId: 1, _id: -1 });
