import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const ZENDESK_IMPORT_RUNS_COLLECTION = 'zendesk_import_runs';
/** ADR-0079 §4: at most one active run per organization. The key is only the tenant; the partial filter keeps it to the active runs. */
export const ZENDESK_IMPORT_ACTIVE_RUN_INDEX_KEY = { tenantId: 1 } as const;

interface CountersDoc {
  collected: number;
  imported: number;
  updated: number;
  skipped: Record<string, number>;
  rejected: Record<string, number>;
  leftOut: Record<string, number>;
  failed: number;
  wouldImport: number;
  wouldUpdate: number;
  attachmentsSkipped: number;
  sideConversations: number;
}

/**
 * One run of the Zendesk import (ADR-0079 §4). A new collection: nothing existing changes shape. Ids, closed words, counts, instants and the export's opaque
 * cursor; never a ticket, a credential or anything of a customer.
 */
export interface ZendeskImportRunDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  dryRun: boolean;
  includeClosed: boolean;
  start: { kind: 'START_TIME' | 'CURSOR'; startTime: Date | null; cursor: string | null };
  /** The created-since cutoff; absent on a run stored before it existed (and null without one): read as no cutoff. */
  createdSince?: Date | null;
  cursor: string | null;
  state: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  phase: 'COLLECTING' | 'IMPORTING';
  counters: CountersDoc;
  startedBy: { kind: 'AGENT' | 'SYSTEM'; agentId: Binary | null };
  cancelRequested: boolean;
  /** True while QUEUED or RUNNING: the field the one-active-run index filters on (a partial filter cannot use `$in` on every server we support). */
  active: boolean;
  queuedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  /** Absent on a run stored before it existed: read as its start (or its queueing). */
  lastProgressAt?: Date;
  failureReason: string | null;
}

const CountersSchema = new Schema<CountersDoc>(
  {
    collected: { type: Number, required: true },
    imported: { type: Number, required: true },
    updated: { type: Number, required: true },
    skipped: { type: Schema.Types.Mixed, default: {} },
    rejected: { type: Schema.Types.Mixed, default: {} },
    leftOut: { type: Schema.Types.Mixed, default: {} },
    failed: { type: Number, required: true },
    wouldImport: { type: Number, required: true },
    wouldUpdate: { type: Number, required: true },
    attachmentsSkipped: { type: Number, required: true },
    sideConversations: { type: Number, required: true },
  },
  { _id: false, minimize: false },
);

export const ZendeskImportRunSchema = new Schema<ZendeskImportRunDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    dryRun: { type: Boolean, required: true },
    includeClosed: { type: Boolean, required: true },
    start: new Schema({ kind: { type: String, required: true }, startTime: { type: Date, default: null }, cursor: { type: String, default: null } }, { _id: false }),
    createdSince: { type: Date, required: false },
    cursor: { type: String, default: null },
    state: { type: String, required: true },
    phase: { type: String, required: true },
    counters: { type: CountersSchema, required: true },
    startedBy: new Schema({ kind: { type: String, required: true }, agentId: { type: Schema.Types.UUID, default: null } }, { _id: false }),
    cancelRequested: { type: Boolean, required: true },
    active: { type: Boolean, required: true },
    queuedAt: { type: Date, required: true },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    lastProgressAt: { type: Date, required: false },
    failureReason: { type: String, default: null },
  },
  { collection: ZENDESK_IMPORT_RUNS_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
// Read by id (the task, the panel) and the active run of the organization: the partial unique index serves the latter.
ZendeskImportRunSchema.index(ZENDESK_IMPORT_ACTIVE_RUN_INDEX_KEY, { unique: true, partialFilterExpression: { active: true }, name: 'zendesk_import_runs_one_active' });
// The panel's list of the runs of the organization, newest first (keyset on `_id`), and the newest complete import.
ZendeskImportRunSchema.index({ tenantId: 1, _id: -1 });
// The item cleanup of the organization (ADR-0079 §4): its runs finished long ago, under the tenant like every read (ADR-0030 §2). The stale-run sweep reads
// its run by id.
ZendeskImportRunSchema.index({ tenantId: 1, finishedAt: 1 }, { partialFilterExpression: { finishedAt: { $type: 'date' } } });
