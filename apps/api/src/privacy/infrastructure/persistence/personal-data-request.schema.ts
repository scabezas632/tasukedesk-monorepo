import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { KEEP_REASONS } from '../../domain/erasure-plan.js';
import type { KeepReason } from '../../domain/erasure-plan.js';
import { EXTENSION_REASONS, IDENTITY_CHECKS, REJECTION_REASONS, REQUEST_KINDS } from '../../domain/personal-data-request.js';
import type { ExtensionReason, IdentityCheck, RejectionReason, RequestKind, RequestOutcome } from '../../domain/personal-data-request.js';

export const PERSONAL_DATA_REQUESTS_COLLECTION = 'personal_data_requests';

/** A request about personal data (ADR-0191 §1). */
export interface PersonalDataRequestDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  sequence: number;
  kind: RequestKind;
  /** Who asked, and the addresses of theirs that are only in copy: `null` once it is closed. */
  pii: { name: string | null; email: string; copyAddresses: string[] } | null;
  askedOn: string;
  dueOn: string;
  identityCheck: IdentityCheck | null;
  ticket: { id: Binary; number: string } | null;
  extension: { reason: ExtensionReason; at: Date; by: Binary } | null;
  /** `null` for what is not an erasure. `contactIds`: who the person is, forgotten when it closes. */
  erasure: { contactIds: Binary[]; kept: Array<{ ticketId: Binary; reason: KeepReason; at: Date; by: Binary }>; texts: Binary[] } | null;
  /** Whether it has an outcome, on its own so that the lists have an index. */
  closed: boolean;
  outcome: { result: RequestOutcome['result']; reason: RejectionReason | null; at: Date; by: Binary } | null;
  openedBy: Binary;
  openedAt: Date;
}

const id = { type: Schema.Types.UUID, required: true } as const;
const text = { type: String, required: true } as const;
const date = { type: Date, required: true } as const;
const person = new Schema({ name: { type: String, default: null }, email: text, copyAddresses: { type: [String], default: [] } }, { _id: false });
const ticket = new Schema({ id, number: text }, { _id: false });
const extension = new Schema({ reason: { type: String, required: true, enum: EXTENSION_REASONS }, at: date, by: id }, { _id: false });
const kept = new Schema({ ticketId: id, reason: { type: String, required: true, enum: KEEP_REASONS }, at: date, by: id }, { _id: false });
const erasure = new Schema({ contactIds: { type: [Schema.Types.UUID], default: [] }, kept: { type: [kept], default: [] }, texts: { type: [Schema.Types.UUID], default: [] } }, { _id: false });
const outcome = new Schema(
  { result: { type: String, required: true, enum: ['ANSWERED', 'REJECTED'] }, reason: { type: String, enum: [...REJECTION_REASONS, null], default: null }, at: date, by: id },
  { _id: false },
);

export const PersonalDataRequestSchema = new Schema<PersonalDataRequestDoc>(
  {
    _id: id,
    version: { type: Number, required: true },
    tenantId: id,
    sequence: { type: Number, required: true },
    kind: { type: String, required: true, enum: REQUEST_KINDS },
    pii: { type: person, default: null },
    askedOn: text,
    dueOn: text,
    identityCheck: { type: String, enum: [...IDENTITY_CHECKS, null], default: null },
    ticket: { type: ticket, default: null },
    extension: { type: extension, default: null },
    erasure: { type: erasure, default: null },
    closed: { type: Boolean, required: true },
    outcome: { type: outcome, default: null },
    openedBy: id,
    openedAt: date,
  },
  { collection: PERSONAL_DATA_REQUESTS_COLLECTION, versionKey: false, timestamps: false },
);

// Every index of a tenant-scoped collection starts with the tenant (ADR-0030).
// One request per number: whoever loses the race takes the next one. It also finds the last number.
PersonalDataRequestSchema.index({ tenantId: 1, sequence: 1 }, { unique: true });
// The open ones by their deadline, and the closed ones from the last.
PersonalDataRequestSchema.index({ tenantId: 1, closed: 1, dueOn: 1, _id: 1 });
PersonalDataRequestSchema.index({ tenantId: 1, closed: 1, _id: -1 });
