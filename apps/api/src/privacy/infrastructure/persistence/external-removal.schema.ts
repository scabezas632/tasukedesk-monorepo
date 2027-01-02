import { Schema } from 'mongoose';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { EXTERNAL_DESTINATIONS } from '../../domain/external-erasure.js';
import type { ExternalDestination } from '../../domain/external-erasure.js';
import { REMOVAL_STOPS } from '../../domain/external-removal.js';
import type { ExternalRemoval, ExternalTrace, RemovalStop } from '../../domain/external-removal.js';

/** One copy that has to be removed outside (ADR-0191 §7): ids, a place and a link of the organization, never of whom it was. It is deleted with the copy. */
export interface ExternalRemovalDoc {
  _id: Binary;
  tenantId: Binary;
  /** `null` for a ticket whose period was over. */
  requestId: Binary | null;
  destination: ExternalDestination;
  ticketId: Binary;
  ticketNumber: string;
  place: string | null;
  url: string | null;
  trace: ExternalTrace;
  deleteIssue: boolean;
  state: ExternalRemoval['state'];
  reason: RemovalStop | null;
  round: number;
  createdAt: Date;
}

const id = { type: Schema.Types.UUID, required: true } as const;
const textOrNull = { type: String, default: null } as const;

export const ExternalRemovalSchema = new Schema<ExternalRemovalDoc>(
  {
    _id: id,
    tenantId: id,
    requestId: { type: Schema.Types.UUID, default: null },
    destination: { type: String, required: true, enum: EXTERNAL_DESTINATIONS },
    ticketId: id,
    ticketNumber: { type: String, default: '' },
    place: textOrNull,
    url: textOrNull,
    trace: { type: Schema.Types.Mixed, required: true },
    deleteIssue: { type: Boolean, required: true },
    state: { type: String, required: true, enum: ['PENDING', 'REMOVED', 'STOPPED'] },
    reason: { type: String, default: null, enum: [...REMOVAL_STOPS, null] },
    round: { type: Number, required: true },
    createdAt: { type: Date, required: true },
  },
  { collection: 'external_removals', versionKey: false, timestamps: false, minimize: false }, // a trace may be empty
);

// The ones of a request, and the ones of expired tickets (`requestId` null) that stopped, by destination and reason.
ExternalRemovalSchema.index({ tenantId: 1, requestId: 1, state: 1, destination: 1, reason: 1, _id: 1 });
// The ones of one expired ticket.
ExternalRemovalSchema.index({ tenantId: 1, ticketId: 1 });
