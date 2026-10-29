import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const COMPANY_SUGGESTIONS_COLLECTION = 'company_suggestions';

/**
 * ADR-0092 §3: one row per domain of a tenant that may become a company. A read model (no version, no events of its own): its count is written whole by the
 * recount, and only the admin's dismissal is a decision, audited through the outbox by `_id`. The domain may be a person's own: it is read only by the
 * organization admin's list and never logged.
 */
export interface CompanySuggestionDoc {
  _id: Binary;
  tenantId: Binary;
  /** Normalized, as a company domain is stored. Unique in the tenant. */
  domain: string;
  /** The contacts of exactly that domain without company, at the last recount; 0 only on a dismissed row. */
  contactCount: number;
  dismissed: boolean;
}

export const CompanySuggestionSchema = new Schema<CompanySuggestionDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    domain: { type: String, required: true },
    contactCount: { type: Number, required: true },
    dismissed: { type: Boolean, required: true },
  },
  { collection: COMPANY_SUGGESTIONS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index starts with the tenant (ADR-0030 §6). One row per domain: the recount upserts by it, and two that race meet on this index.
export const COMPANY_SUGGESTION_DOMAIN_INDEX_KEY = { tenantId: 1, domain: 1 } as const;
CompanySuggestionSchema.index(COMPANY_SUGGESTION_DOMAIN_INDEX_KEY, { unique: true });
// The list: the suggestions (dismissed or not) with the most contacts first, keyset on the count and the id.
export const COMPANY_SUGGESTION_LIST_INDEX_KEY = { tenantId: 1, dismissed: 1, contactCount: -1, _id: 1 } as const;
CompanySuggestionSchema.index(COMPANY_SUGGESTION_LIST_INDEX_KEY);
