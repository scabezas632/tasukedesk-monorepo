import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const CONTACTS_COLLECTION = 'contacts';

export interface IdentityDoc {
  productId: Binary;
  /** The product's own id for its user (the `sub` of its token). A pseudonymous identifier of a person: personal data. */
  externalUserId: string;
}

/** ADR-0116 §3: an identity at a product group. The external user id is personal data, as in `IdentityDoc`. */
export interface GroupIdentityDoc {
  groupId: Binary;
  externalUserId: string;
}

/**
 * What identifies a person is kept apart: the `pii` subdocument (address, display name and the search keys made from it, ADR-0057) and the external user ids
 * inside `identities` and `groupIdentities`. Nothing personal lives anywhere else in this document, except what somebody said of an incident (`affectedBy`),
 * and nothing personal ever reaches an event, a log line, a span or the audit trail. An erasure deletes the whole document (ADR-0191 §4), and so does its
 * period when the contact has no ticket (§6, by `lastActivityAt`).
 */
export interface ContactDoc extends VersionedDoc {
  /** ADR-0030 §6: the tenant the contact belongs to, stamped by the TenantScopedCollection. A contact is shared by the products of its tenant, never across tenants. */
  tenantId: Binary;
  companyId: Binary | null;
  identities: IdentityDoc[];
  /** ADR-0116 §3: the identities at product groups; absent on a contact stored before groups (read as none, no migration). */
  groupIdentities?: GroupIdentityDoc[];
  /**
   * ADR-0057: the products that KNOW the contact (ADR-0032): those of its identities, written with the aggregate, and those where it has a ticket or opened an article (ADR-0170
   * §10), added by the handler of the ticket events and by the academy (`MongoContactKnownProducts`). A read-side column of the directory: a set that only grows (`$addToSet`), never
   * part of the aggregate nor of its version. Optional in the type because the versioned `$set` of the repository never carries it (it would erase what was added); every stored
   * contact has it.
   */
  knownInProductIds?: Binary[];
  /**
   * ADR-0173 §4, §10: the incidents they said «Me pasa lo mismo» of, each once, and when. Written by Shirase (`MongoBulletinCustomers`), never by the aggregate, and forgotten 90 days
   * after each one is resolved. Absent on a contact that never said it.
   */
  affectedBy?: { bulletinId: Binary; at: Date }[];
  /** ADR-0061 §8: a reply to the current address bounced (the date and the code; the address is under `pii.bouncedEmail`). Absent on contacts stored before it. */
  bounce?: { at: Date; code: string } | null;
  /** When bounces were last settled (the flag cleared, or an authenticated e-mail confirmed the address with no flag): a bounce recorded at or before it never flags. */
  bounceClearedAt?: Date | null;
  /** ADR-0191 §6: when they last wrote or came in, to the day. Absent on one that an older release stored: the daily task of the periods counts it from then. */
  lastActivityAt?: Date | null;
  /** ADR-0191 §5: since when nobody uses their data, because they asked for it. Absent or `null` on everybody else. */
  frozenAt?: Date | null;
  pii: {
    /** Normalized (`normalizeEmail`): lower case, so the unique index below is case-insensitive by construction. */
    email: string;
    displayName: string;
    /** `searchTokens(displayName)`: the words of the name without accents or capitals, what the directory searches by prefix (ADR-0057). Derived on every save. */
    nameTokens: string[];
    /** The address the bounce flag is about (ADR-0061 §8); null when there is no flag. Personal data. */
    bouncedEmail?: string | null;
    /**
     * ADR-0092 §1: the normalized domain of `email`, derived on every save (null when there is no address). Under `pii` because a domain of one's own can
     * identify a person. Absent on contacts stored before it until migration 2026-10-29-001 backfills it.
     */
    emailDomain?: string | null;
  };
}

const IdentitySchema = new Schema<IdentityDoc>(
  {
    productId: { type: Schema.Types.UUID, required: true },
    externalUserId: { type: String, required: true },
  },
  { _id: false },
);

const GroupIdentitySchema = new Schema<GroupIdentityDoc>(
  {
    groupId: { type: Schema.Types.UUID, required: true },
    externalUserId: { type: String, required: true },
  },
  { _id: false },
);

const PiiSchema = new Schema<ContactDoc['pii']>(
  {
    email: { type: String, required: true },
    displayName: { type: String, required: true },
    nameTokens: { type: [String], default: [] },
    bouncedEmail: { type: String, required: false, default: null },
    emailDomain: { type: String, required: false, default: null },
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
    groupIdentities: { type: [GroupIdentitySchema], default: undefined },
    knownInProductIds: { type: [{ type: Schema.Types.UUID }], default: [] },
    affectedBy: { type: [new Schema({ bulletinId: { type: Schema.Types.UUID, required: true }, at: { type: Date, required: true } }, { _id: false })], default: undefined },
    bounce: { type: new Schema({ at: { type: Date, required: true }, code: { type: String, required: true } }, { _id: false }), required: false, default: null },
    bounceClearedAt: { type: Date, required: false, default: null },
    lastActivityAt: { type: Date, required: false, default: null },
    frozenAt: { type: Date, required: false, default: null },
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
// ADR-0116 §3: one contact per identity at a group, in its own index (the products' one cannot hold a group id: a contact with group identities only would index there as
// `productId: null` and two of them would collide). Partial like it, so the contacts with none, every contact stored before groups among them, are not in it.
export const CONTACT_GROUP_IDENTITY_INDEX_KEY = { tenantId: 1, 'groupIdentities.groupId': 1, 'groupIdentities.externalUserId': 1 } as const;
ContactSchema.index(CONTACT_GROUP_IDENTITY_INDEX_KEY, { unique: true, partialFilterExpression: { 'groupIdentities.externalUserId': { $exists: true } } });

// The directory (ADR-0057), tenant first like every index. A page is a keyset on `_id` descending (UUIDv7: the order of creation): the contacts a product knows end in that
// order, and so do the contacts of a company. A search by name compares the beginning of the words of the name (`^word` on `pii.nameTokens`, an anchored regular expression the
// index serves as a range); an array cannot share a compound index with another array, so it does not carry the products: those are checked on the documents it finds.
// A search by address uses the unique index of the address above (its partial filter repeated in the query).
export const CONTACT_KNOWN_IN_INDEX_KEY = { tenantId: 1, knownInProductIds: 1, _id: -1 } as const;
export const CONTACT_NAME_TOKENS_INDEX_KEY = { tenantId: 1, 'pii.nameTokens': 1 } as const;
export const CONTACT_COMPANY_INDEX_KEY = { tenantId: 1, companyId: 1, _id: -1 } as const;
ContactSchema.index(CONTACT_KNOWN_IN_INDEX_KEY);
ContactSchema.index(CONTACT_NAME_TOKENS_INDEX_KEY);
ContactSchema.index(CONTACT_COMPANY_INDEX_KEY);

// ADR-0092 §1 and §3: the contacts of a domain without a company (`companyId: null`), walked in pages by `_id` ascending when the domain is added to a
// company and counted for the suggestions. The ADR names `{ tenantId, pii.emailDomain, companyId }`; `_id` last lets the same index serve the keyset order
// of the pages, so neither the walk nor the count scans or sorts in memory.
export const CONTACT_EMAIL_DOMAIN_INDEX_KEY = { tenantId: 1, 'pii.emailDomain': 1, companyId: 1, _id: 1 } as const;
ContactSchema.index(CONTACT_EMAIL_DOMAIN_INDEX_KEY);

// ADR-0173 §4: who said «Me pasa lo mismo» of a bulletin. Partial: most contacts never say it.
export const CONTACT_AFFECTED_BY_INDEX_KEY = { tenantId: 1, 'affectedBy.bulletinId': 1 } as const;
ContactSchema.index(CONTACT_AFFECTED_BY_INDEX_KEY, { partialFilterExpression: { 'affectedBy.bulletinId': { $exists: true } } });

// ADR-0191 §6: the ones that did nothing for longer than their period, the longest first.
export const CONTACT_LAST_ACTIVITY_INDEX_KEY = { tenantId: 1, lastActivityAt: 1, _id: 1 } as const;
ContactSchema.index(CONTACT_LAST_ACTIVITY_INDEX_KEY);

// ADR-0191 §5: who is frozen, the newest first. Partial: almost nobody is. A query has to ask for the type too, or the planner cannot use it.
export const CONTACT_FROZEN_INDEX_KEY = { tenantId: 1, frozenAt: -1, _id: -1 } as const;
ContactSchema.index(CONTACT_FROZEN_INDEX_KEY, { partialFilterExpression: { frozenAt: { $type: 'date' } } });
