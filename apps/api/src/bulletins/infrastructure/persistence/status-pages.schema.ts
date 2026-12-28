import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { StatusPageHistory } from '../../domain/status-pages.js';

export const STATUS_PAGES_COLLECTION = 'status_pages';

/**
 * One document per organization (ADR-0173 §8), as its catalog: `_id` is the tenant id, so no other index is needed, and that an address is of one page only is checked and saved
 * together under one version. No personal data.
 */
export interface StatusPagesDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection; the same value as `_id`. */
  tenantId: Binary;
  timeZone: string | null;
  showsUngrouped: boolean;
  history: StatusPageHistory;
  /** `groupId` is `null` in the general page, and `domain` in one without a domain. */
  pages: { groupId: Binary | null; on: boolean; slug: string; domain: string | null; alone: boolean; formerAddresses: string[] }[];
}

const PageSchema = new Schema(
  {
    groupId: { type: Schema.Types.UUID, required: false, default: null },
    on: { type: Boolean, required: true },
    slug: { type: String, required: true },
    domain: { type: String, required: false, default: null },
    alone: { type: Boolean, required: true },
    formerAddresses: { type: [String], required: true },
  },
  { _id: false },
);

export const StatusPagesSchema = new Schema<StatusPagesDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    timeZone: { type: String, required: false, default: null },
    showsUngrouped: { type: Boolean, required: true },
    history: { type: String, required: true },
    pages: { type: [PageSchema], required: true },
  },
  { collection: STATUS_PAGES_COLLECTION, versionKey: false, timestamps: false },
);
