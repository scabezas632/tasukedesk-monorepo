import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { ZendeskImportRunAlreadyActiveError } from '../../domain/zendesk-import.errors.js';
import { ACTIVE_ZENDESK_IMPORT_RUN_STATES, ZENDESK_IMPORT_RUN_FAILURE_REASONS, ZendeskImportRun } from '../../domain/zendesk-import-run.js';
import type { ZendeskImportRunFailureReason, ZendeskImportRunSnapshot, ZendeskImportRunStart } from '../../domain/zendesk-import-run.js';
import type { ZendeskImportRunReader } from '../../application/ports/zendesk-import-run.reader.js';
import type { ZendeskImportRunRepository } from '../../domain/zendesk-import-run.repository.js';
import { ZENDESK_IMPORT_ACTIVE_RUN_INDEX_KEY } from './zendesk-import-run.schema.js';
import type { ZendeskImportRunDoc } from './zendesk-import-run.schema.js';

const AGGREGATE_TYPE = 'ZendeskImportRun';

/** A document the writer never produces (a bad write, a manual edit): a fault the request or task fails on, never a run made up from defaults. */
const corrupt = (doc: ZendeskImportRunDoc, what: string): Error => new Error(`The stored Zendesk import run ${fromBinary(doc._id)} is corrupt: ${what}`);

function startOf(doc: ZendeskImportRunDoc): ZendeskImportRunStart {
  const { start } = doc;
  if (start.kind === 'CURSOR') {
    if (typeof start.cursor !== 'string' || start.cursor.trim() === '') throw corrupt(doc, 'a cursor start without its cursor');
    return { kind: 'CURSOR', cursor: start.cursor };
  }
  if (!(start.startTime instanceof Date) || Number.isNaN(start.startTime.getTime())) throw corrupt(doc, 'a time start without its time');
  return { kind: 'START_TIME', startTime: start.startTime };
}

/** No field (a run stored before the cutoff existed) or null: no cutoff. Anything else that is not a date is corrupt. */
function createdSinceOf(doc: ZendeskImportRunDoc): Date | null {
  const { createdSince } = doc;
  if (createdSince === undefined || createdSince === null) return null;
  if (!(createdSince instanceof Date) || Number.isNaN(createdSince.getTime())) throw corrupt(doc, 'a created-since cutoff that is no date');
  return createdSince;
}

function failureReasonOf(doc: ZendeskImportRunDoc): ZendeskImportRunFailureReason | null {
  if (doc.failureReason === null) return null;
  if (!(ZENDESK_IMPORT_RUN_FAILURE_REASONS as readonly string[]).includes(doc.failureReason)) throw corrupt(doc, 'a failure reason the model does not have');
  return doc.failureReason as ZendeskImportRunFailureReason;
}

const toAggregate = (doc: ZendeskImportRunDoc): ZendeskImportRun =>
  ZendeskImportRun.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    dryRun: doc.dryRun,
    includeClosed: doc.includeClosed,
    start: startOf(doc),
    createdSince: createdSinceOf(doc),
    cursor: doc.cursor,
    state: doc.state,
    phase: doc.phase,
    counters: { ...doc.counters, skipped: { ...doc.counters.skipped }, rejected: { ...doc.counters.rejected }, leftOut: { ...doc.counters.leftOut } },
    startedBy: doc.startedBy.kind === 'AGENT' && doc.startedBy.agentId !== null ? { kind: 'AGENT', agentId: fromBinary(doc.startedBy.agentId) } : { kind: 'SYSTEM' },
    cancelRequested: doc.cancelRequested,
    queuedAt: doc.queuedAt,
    startedAt: doc.startedAt,
    finishedAt: doc.finishedAt,
    lastProgressAt: doc.lastProgressAt ?? doc.startedAt ?? doc.queuedAt,
    failureReason: failureReasonOf(doc),
  });

function toDocument(s: ZendeskImportRunSnapshot): Omit<ZendeskImportRunDoc, 'version' | 'tenantId'> {
  return {
    _id: toBinary(s.id),
    dryRun: s.dryRun,
    includeClosed: s.includeClosed,
    start: s.start.kind === 'CURSOR' ? { kind: 'CURSOR', startTime: null, cursor: s.start.cursor } : { kind: 'START_TIME', startTime: s.start.startTime, cursor: null },
    createdSince: s.createdSince,
    cursor: s.cursor,
    state: s.state,
    phase: s.phase,
    counters: { ...s.counters, skipped: { ...s.counters.skipped }, rejected: { ...s.counters.rejected }, leftOut: { ...s.counters.leftOut } },
    startedBy: s.startedBy.kind === 'AGENT' ? { kind: 'AGENT', agentId: toBinary(s.startedBy.agentId) } : { kind: 'SYSTEM', agentId: null },
    cancelRequested: s.cancelRequested,
    active: ACTIVE_ZENDESK_IMPORT_RUN_STATES.includes(s.state),
    queuedAt: s.queuedAt,
    startedAt: s.startedAt,
    finishedAt: s.finishedAt,
    lastProgressAt: s.lastProgressAt,
    failureReason: s.failureReason,
  };
}

/**
 * `zendesk_import_runs` (ADR-0079 §4) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the
 * version. The unique partial index on the tenant of the active runs is the one-active-run rule: its violation is `ZendeskImportRunAlreadyActiveError`. It is
 * also the reader of the runs (the panel's list, newest first by id, and the cutover's last complete import).
 */
export class MongoZendeskImportRunRepository implements ZendeskImportRunRepository, ZendeskImportRunReader {
  constructor(
    private readonly runs: TenantScopedCollection<ZendeskImportRunDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<ZendeskImportRun>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.runs.findOne({ _id: toBinary(canonical) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findActive(): Promise<Option<ZendeskImportRun>> {
    const doc = await this.runs.findOne({ active: true });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async save(run: ZendeskImportRun): Promise<Result<void, ConcurrencyError | ZendeskImportRunAlreadyActiveError>> {
    try {
      return await this.writer.saveAggregate(this.runs, run, { aggregateType: AGGREGATE_TYPE, document: toDocument(run.toSnapshot()) });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows that this one means a second active run.
      if (isDuplicateKeyOn(error, ...(Object.keys(ZENDESK_IMPORT_ACTIVE_RUN_INDEX_KEY) as [string]))) return Err(new ZendeskImportRunAlreadyActiveError());
      throw error;
    }
  }

  async list(before: string | undefined, limit: number): Promise<readonly ZendeskImportRunSnapshot[]> {
    const canonical = before === undefined ? undefined : canonicalUuid(before);
    if (before !== undefined && canonical === undefined) return [];
    // The driver's collection, not the model: Mongoose casts a BSON UUID and refuses `$lt` on it, and the keyset needs it on `_id`.
    const docs = await this.runs.driver.find(canonical === undefined ? {} : { _id: { $lt: toBinary(canonical) } }, { sort: { _id: -1 }, limit });
    return docs.map((doc) => toAggregate(doc).toSnapshot());
  }

  async latest(): Promise<Option<ZendeskImportRunSnapshot>> {
    const [doc] = await this.runs.driver.find({}, { sort: { _id: -1 }, limit: 1 });
    return doc === undefined ? None : Some(toAggregate(doc).toSnapshot());
  }

  async lastCompleteImport(includeClosed: boolean): Promise<Option<ZendeskImportRunSnapshot>> {
    const [doc] = await this.runs.driver.find({ state: 'COMPLETED', dryRun: false, includeClosed, 'counters.failed': 0, cursor: { $type: 'string' } }, { sort: { _id: -1 }, limit: 1 });
    return doc === undefined ? None : Some(toAggregate(doc).toSnapshot());
  }

  async finishedBefore(cutoff: Date): Promise<readonly string[]> {
    const docs = await this.runs.driver.find({ finishedAt: { $lt: cutoff } }, { projection: { _id: 1 } });
    return docs.map((doc) => fromBinary(doc._id));
  }
}
