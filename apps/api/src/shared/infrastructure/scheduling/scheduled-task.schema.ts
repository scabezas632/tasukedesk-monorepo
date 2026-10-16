import { Schema } from 'mongoose';
import type { Binary } from '../persistence/uuid-binary.js';

export const SCHEDULED_TASKS_COLLECTION = 'scheduled_tasks';

/**
 * State machine of a task (ADR-0006):
 *
 *   PENDING --claim--> RUNNING --COMPLETED--> COMPLETED
 *      ^  |               |
 *      |  cancel          +--RESCHEDULED / DEFERRED / failure with attempts left--> PENDING (runAt moves)
 *      |  v               +--PermanentHandlerError, unknown type, attempts used up--> FAILED (kept, never retried)
 *   CANCELLED             +--lease expired (its worker died)--> claimable again
 */
export const ScheduledTaskStatus = {
  PENDING: 'PENDING',
  RUNNING: 'RUNNING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
} as const;
export type ScheduledTaskStatus = (typeof ScheduledTaskStatus)[keyof typeof ScheduledTaskStatus];

/** How long a completed or cancelled task is kept (for debugging) before the TTL index removes it. A failed one is kept until someone decides. */
export const FINISHED_TASK_RETENTION_MS = 7 * 24 * 3600 * 1000;

/** Sanitized: the name and code of an error, never its message (messages can echo values). */
export interface ScheduledTaskError {
  name: string;
  code?: string | number;
}

/** One document per task. Ids are BSON UUID (ADR-0018). */
export interface ScheduledTaskDoc {
  _id: Binary;
  /** The tenant the task runs in (ADR-0030); stamped by the chokepoint from the context that scheduled it. */
  tenantId: Binary;
  type: string;
  /** Ids and facts only (golden rule 7); never logged. */
  payload: Record<string, unknown>;
  runAt: Date;
  status: ScheduledTaskStatus;
  /** Present only while the task is PENDING or RUNNING: the unique index on it keeps one active task per key and tenant. */
  dedupeKey?: string;
  /** The sequence the task belongs to (`TaskSequence`): it runs only once no task of the key with a smaller position is pending or running. */
  sequenceKey?: string;
  sequencePosition?: string;
  /** Runs started since the last completion or reschedule (a deferral gives its run back). */
  attempts: number;
  /** When the current streak of `DEFERRED` runs began (`ScheduledTaskRun.deferredSince`); absent once a run answers anything else. */
  deferredSince?: Date;
  /** Pauses in a row because the tenant's location could not be looked up; sets the backoff of the next one. Absent (0) once a lookup works. */
  locationPauses?: number;
  claimedBy: string | null;
  leaseUntil: Date | null;
  lastError: ScheduledTaskError | null;
  createdAt: Date;
  finishedAt: Date | null;
  /** Set when a task completes or is cancelled: the TTL index removes it then. */
  purgeAt?: Date;
}

export const ScheduledTaskSchema = new Schema<ScheduledTaskDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    type: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, required: true },
    runAt: { type: Date, required: true },
    status: { type: String, enum: Object.values(ScheduledTaskStatus), required: true },
    dedupeKey: { type: String },
    sequenceKey: { type: String },
    sequencePosition: { type: String },
    attempts: { type: Number, required: true },
    locationPauses: { type: Number, required: false },
    deferredSince: { type: Date, required: false },
    claimedBy: { type: String, default: null },
    leaseUntil: { type: Date, default: null },
    lastError: { type: Schema.Types.Mixed, default: null },
    createdAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
    purgeAt: { type: Date },
  },
  { collection: SCHEDULED_TASKS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);

// The runner's claim of due tasks and its reclaim of expired leases, across tenants (like the outbox dispatcher).
ScheduledTaskSchema.index({ status: 1, runAt: 1 });
ScheduledTaskSchema.index({ status: 1, leaseUntil: 1 });
// One active task per key in a tenant: the field exists only while the task is PENDING or RUNNING.
ScheduledTaskSchema.index({ tenantId: 1, dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $exists: true } } });
// The runner's look for an earlier task of the same sequence before it runs one.
ScheduledTaskSchema.index({ tenantId: 1, sequenceKey: 1, sequencePosition: 1 }, { partialFilterExpression: { sequenceKey: { $exists: true } } });
// Completed and cancelled tasks go after the retention; a document without `purgeAt` (pending, running, failed) never expires.
ScheduledTaskSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
