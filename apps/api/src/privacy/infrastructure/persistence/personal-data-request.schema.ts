import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { CorrectedField } from '../../domain/correction.js';
import { DATA_FILE_STATES, FILE_LANGUAGES } from '../../domain/data-file.js';
import type { DataFile, DataFileCounts, FileLanguage } from '../../domain/data-file.js';
import { KEEP_REASONS } from '../../domain/erasure-plan.js';
import type { KeepReason } from '../../domain/erasure-plan.js';
import { ERASING_CONTEXTS, ERASURE_STEP_STATES } from '../../domain/erasure-run.js';
import type { ErasingContext, ErasureCounts, ErasureStep } from '../../domain/erasure-run.js';
import { EXTERNAL_DESTINATIONS } from '../../domain/external-erasure.js';
import type { ExternalCopy, ExternalDestination, IssueEnding } from '../../domain/external-erasure.js';
import { EXTENSION_REASONS, IDENTITY_CHECKS, REJECTION_REASONS, REQUEST_KINDS } from '../../domain/personal-data-request.js';
import type { ExtensionReason, IdentityCheck, RejectionReason, RequestKind, RequestOutcome } from '../../domain/personal-data-request.js';

export const PERSONAL_DATA_REQUESTS_COLLECTION = 'personal_data_requests';

/** A request about personal data (ADR-0191 §1). */
export interface PersonalDataRequestDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  sequence: number;
  kind: RequestKind;
  /** Who asked, the addresses of theirs that are only in copy, every address an erasure under way goes over, and what the officer tells of the internal texts: `null` once it is closed. */
  pii: { name: string | null; email: string; copyAddresses: string[]; erasedAddresses?: string[]; extract?: string } | null;
  askedOn: string;
  dueOn: string;
  identityCheck: IdentityCheck | null;
  ticket: { id: Binary; number: string } | null;
  extension: { reason: ExtensionReason; at: Date; by: Binary } | null;
  /** `null` for what is not an erasure. `contactIds`: who the person is, forgotten when it closes. */
  erasure: { contactIds: Binary[]; kept: Array<{ ticketId: Binary; reason: KeepReason; at: Date; by: Binary }>; texts: Binary[] } | null;
  /** The erasure once it is confirmed. `reach`: what it goes over, `null` until it starts and once the request closes; its addresses are in `pii`. Absent before it existed. */
  run?: {
    confirmedAt: Date;
    confirmedBy: Binary;
    startsAt: Date;
    startedAt: Date | null;
    finishedAt: Date | null;
    reach: { contactIds: Binary[]; erased: Binary[]; inCopy: Binary[]; texts: Binary[] } | null;
    counts: ErasureCounts | null;
    steps: Array<{ context: ErasingContext; state: ErasureStep['state']; at: Date | null; remaining: number | null }>;
    /** ADR-0191 §7: what happens with an issue of Linear. Absent before the copies were removed by themselves, as the `id` and the `byHand` of a copy. */
    issues?: IssueEnding;
    /** `copies` is empty once the request closes. */
    external: Array<{ destination: ExternalDestination; count: number; copies: Array<{ id?: Binary; ticketId: Binary; ticketNumber: string; place: string | null; url: string | null; byHand?: ExternalCopy['byHand'] }>; doneAt: Date | null; doneBy: Binary | null }>;
  } | null;
  /** ADR-0191 §3, of who asks to see their data or to take them away. Its content is in the store of the files, under `file.id` and `file.attempt`. Absent before it existed. */
  disclosure?: {
    contactIds: Binary[];
    file: {
      id: Binary;
      language: FileLanguage;
      state: DataFile['state'];
      askedAt: Date;
      askedBy: Binary;
      endedAt: Date | null;
      expiresAt: Date | null;
      size: number | null;
      counts: DataFileCounts | null;
      downloads: number;
      /** Both absent before they were counted: there was only one. */
      attempts?: number;
      attempt?: number | null;
    } | null;
  } | null;
  /** ADR-0191 §5, of who asks to freeze their data. `contactIds` and `accepted` are empty once it closes. Absent before it existed. */
  freeze?: {
    contactIds: Binary[];
    accepted: Array<{ ticketId: Binary; at: Date; by: Binary }>;
    done: { at: Date; by: Binary; tickets: number; goingOn: number } | null;
  } | null;
  /** ADR-0191 §5, of who asks to correct their data: what was corrected, never the values. `contactIds` is empty once it closes. Absent before it existed. */
  correction?: { contactIds: Binary[]; done: Array<{ at: Date; by: Binary; fields: CorrectedField[]; tickets: number }> } | null;
  /** Whether it has an outcome, on its own so that the lists have an index. */
  closed: boolean;
  outcome: { result: RequestOutcome['result']; reason: RejectionReason | null; at: Date; by: Binary } | null;
  openedBy: Binary;
  openedAt: Date;
}

const id = { type: Schema.Types.UUID, required: true } as const;
const text = { type: String, required: true } as const;
const date = { type: Date, required: true } as const;
const person = new Schema({ name: { type: String, default: null }, email: text, copyAddresses: { type: [String], default: [] }, erasedAddresses: { type: [String], default: undefined }, extract: { type: String, default: undefined } }, { _id: false });
const ticket = new Schema({ id, number: text }, { _id: false });
const extension = new Schema({ reason: { type: String, required: true, enum: EXTENSION_REASONS }, at: date, by: id }, { _id: false });
const kept = new Schema({ ticketId: id, reason: { type: String, required: true, enum: KEEP_REASONS }, at: date, by: id }, { _id: false });
const erasure = new Schema({ contactIds: { type: [Schema.Types.UUID], default: [] }, kept: { type: [kept], default: [] }, texts: { type: [Schema.Types.UUID], default: [] } }, { _id: false });
const ids = { type: [Schema.Types.UUID], default: [] };
const count = { type: Number, required: true } as const;
const orNull = { type: Date, default: null } as const;
const step = new Schema({ context: { type: String, required: true, enum: ERASING_CONTEXTS }, state: { type: String, required: true, enum: ERASURE_STEP_STATES }, at: orNull, remaining: { type: Number, default: null } }, { _id: false });
const textOrNull = { type: String, default: null } as const;
const copy = new Schema({ id, ticketId: id, ticketNumber: { type: String, required: true }, place: textOrNull, url: textOrNull, byHand: { type: String, default: null, enum: ['SOMEBODY_ELSES', 'NOT_KNOWN', null] } }, { _id: false });
const external = new Schema({ destination: { type: String, required: true, enum: EXTERNAL_DESTINATIONS }, count, copies: { type: [copy], default: [] }, doneAt: orNull, doneBy: { type: Schema.Types.UUID, default: null } }, { _id: false });
const run = new Schema(
  {
    confirmedAt: date,
    confirmedBy: id,
    startsAt: date,
    startedAt: orNull,
    finishedAt: orNull,
    reach: { type: new Schema({ contactIds: ids, erased: ids, inCopy: ids, texts: ids }, { _id: false }), default: null },
    counts: { type: new Schema({ tickets: count, inCopy: count, texts: count }, { _id: false }), default: null },
    steps: { type: [step], default: [] },
    issues: { type: String, required: true, enum: ['EMPTY', 'DELETE'] },
    external: { type: [external], default: [] },
  },
  { _id: false },
);
const file = new Schema(
  {
    id,
    language: { type: String, required: true, enum: FILE_LANGUAGES },
    state: { type: String, required: true, enum: DATA_FILE_STATES },
    askedAt: date,
    askedBy: id,
    endedAt: orNull,
    expiresAt: orNull,
    size: { type: Number, default: null },
    counts: { type: new Schema({ tickets: count, messages: count, files: count, withheld: count }, { _id: false }), default: null },
    downloads: count,
    attempts: count,
    attempt: { type: Number, default: null },
  },
  { _id: false },
);
const disclosure = new Schema({ contactIds: ids, file: { type: file, default: null } }, { _id: false });
const freeze = new Schema(
  {
    contactIds: ids,
    accepted: { type: [new Schema({ ticketId: id, at: date, by: id }, { _id: false })], default: [] },
    done: { type: new Schema({ at: date, by: id, tickets: count, goingOn: count }, { _id: false }), default: null },
  },
  { _id: false },
);
const correction = new Schema(
  { contactIds: ids, done: { type: [new Schema({ at: date, by: id, fields: { type: [String], required: true }, tickets: count }, { _id: false })], default: [] } },
  { _id: false },
);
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
    run: { type: run, default: null },
    disclosure: { type: disclosure, default: null },
    freeze: { type: freeze, default: null },
    correction: { type: correction, default: null },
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
