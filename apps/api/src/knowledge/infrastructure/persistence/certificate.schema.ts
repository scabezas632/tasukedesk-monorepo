import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { CertificateKind } from '../../domain/certificate.js';

export const CERTIFICATES_COLLECTION = 'certificates';

/**
 * A certificate (ADR-0170 §7), as everything was called the day it was issued. The name of the person is personal data and lives under `pii`, like in the other collections: never in a log, an
 * event or the audit trail, and neither is why it was annulled, which is text a person typed. It stays until somebody asks to erase it (§10).
 */
export interface CertificateDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  productId: Binary;
  contactId: Binary;
  kind: CertificateKind;
  /** The article or the course. */
  subjectId: Binary;
  title: string;
  academyName: string;
  /** Who signed it the day it was issued; absent in one of before there were signatures. */
  signature?: { name: string; role: string } | null;
  /** Which exam they passed; `null` for a course they finished without one. */
  examNumber: number | null;
  earnedAt: Date;
  /** The day it was where the product is, `2027-01-03`. */
  earnedOn: string;
  issuedAt: Date;
  pii: { name: string };
  annulment: { at: Date; by: Binary | null; reason: string } | null;
  /** What its public address ends in, and whether its person has it public now; `null` until they make it so for the first time. */
  link: { code: string; shared: boolean } | null;
}

const uuid = { type: Schema.Types.UUID, required: true } as const;
const text = { type: String, required: true } as const;
const day = { type: Date, required: true } as const;

const annulment = new Schema({ at: day, by: { type: Schema.Types.UUID, default: null }, reason: text }, { _id: false });
const signature = new Schema({ name: text, role: { type: String, default: '' } }, { _id: false });
const link = new Schema({ code: text, shared: { type: Boolean, required: true } }, { _id: false });

export const CertificateSchema = new Schema<CertificateDoc>(
  {
    _id: uuid,
    version: { type: Number, required: true },
    tenantId: uuid,
    productId: uuid,
    contactId: uuid,
    kind: { type: String, enum: ['ARTICLE', 'COURSE', 'PATH'] satisfies CertificateKind[], required: true },
    subjectId: uuid,
    title: text,
    academyName: text,
    signature: { type: signature, default: null },
    examNumber: { type: Number, default: null },
    earnedAt: day,
    earnedOn: text,
    issuedAt: day,
    pii: { type: new Schema<CertificateDoc['pii']>({ name: text }, { _id: false }), required: true },
    annulment: { type: annulment, default: null },
    link: { type: link, default: null },
  },
  { collection: CERTIFICATES_COLLECTION, versionKey: false, timestamps: false },
);
// Unique: two tabs that open it at once leave one. It also serves those of a person, and those that a page of people has of one thing.
CertificateSchema.index({ tenantId: 1, contactId: 1, subjectId: 1 }, { unique: true });
CertificateSchema.index({ tenantId: 1, productId: 1 }); // how many a product gave, and everything of it, for its deletion
// Of those with a link only: the page anybody may ask for, and that no code leads to two. By `$exists`: MongoDB does not use one by `$type` for an equality.
CertificateSchema.index({ tenantId: 1, 'link.code': 1 }, { unique: true, partialFilterExpression: { 'link.code': { $exists: true } } });
