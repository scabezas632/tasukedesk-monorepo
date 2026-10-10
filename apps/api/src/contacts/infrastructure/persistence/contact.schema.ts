import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const CONTACTS_COLLECTION = 'contacts';

export interface IdentityDoc {
  productId: Binary;
  /** The product's own id for its user (the `sub` of its token). A pseudonymous identifier of a person: personal data. */
  externalUserId: string;
}

/**
 * RETENTION (Ley 21.719, Phase 4): everything that identifies a person is kept apart so that an anonymizer clears it in
 * one place. That is the `pii` subdocument (address and display name) and the external user ids inside `identities`:
 * an update that sets `pii` to a tombstone and empties `identities` anonymizes a contact. Nothing personal lives anywhere
 * else in this document, and nothing personal ever reaches an event, a log line, a span or the audit trail. The company
 * link is an id and stays. The anonymizer itself is not built yet; this layout is what it relies on (see its test).
 */
export interface ContactDoc extends VersionedDoc {
  /** ADR-0030 §6: the tenant the contact belongs to, stamped by the TenantScopedCollection. A contact is shared by the products of its tenant, never across tenants. */
  tenantId: Binary;
  companyId: Binary | null;
  identities: IdentityDoc[];
  pii: {
    /** Normalized (`normalizeEmail`): lower case, so the unique index below is case-insensitive by construction. */
    email: string;
    displayName: string;
  };
}

const IdentitySchema = new Schema<IdentityDoc>(
  {
    productId: { type: Schema.Types.UUID, required: true },
    externalUserId: { type: String, required: true },
  },
  { _id: false },
);

const PiiSchema = new Schema<ContactDoc['pii']>(
  {
    email: { type: String, required: true },
    displayName: { type: String, required: true },
  },
  { _id: false },
);

export const ContactSchema = new Schema<ContactDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    companyId: { type: Schema.Types.UUID, required: false, default: null },
    identities: { type: [IdentitySchema], default: [] },
    pii: { type: PiiSchema, required: true },
  },
  { collection: CONTACTS_COLLECTION, versionKey: false, timestamps: false },
);

// One contact per address and one per external identity IN A TENANT (docs/03, ADR-0023, ADR-0030 §6: every index starts with the tenant), under
// concurrency too: the loser of two writers that both found the address or the identity free fails with a duplicate key. Both indexes are PARTIAL so
// that they only hold what exists: an anonymized contact (no address string) and any contact without identities (an empty array would be stored as one
// `undefined` entry by a multikey index, and two such contacts would collide).
export const CONTACT_EMAIL_INDEX_KEY = { tenantId: 1, 'pii.email': 1 } as const;
export const CONTACT_IDENTITY_INDEX_KEY = { tenantId: 1, 'identities.productId': 1, 'identities.externalUserId': 1 } as const;
ContactSchema.index(CONTACT_EMAIL_INDEX_KEY, { unique: true, partialFilterExpression: { 'pii.email': { $type: 'string' } } });
ContactSchema.index(CONTACT_IDENTITY_INDEX_KEY, { unique: true, partialFilterExpression: { 'identities.externalUserId': { $exists: true } } });
