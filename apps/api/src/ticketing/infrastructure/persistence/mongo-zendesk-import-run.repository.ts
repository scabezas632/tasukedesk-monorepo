import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { ZendeskImportRunAlreadyActiveError } from '../../domain/zendesk-import.errors.js';
import { ACTIVE_ZENDESK_IMPORT_RUN_STATES, ZendeskImportRun } from '../../domain/zendesk-import-run.js';
import type { ZendeskImportRunFailureReason, ZendeskImportRunSnapshot, ZendeskImportRunStart } from '../../domain/zendesk-import-run.js';
import type { ZendeskImportRunRepository } from '../../domain/zendesk-import-run.repository.js';
import { ZENDESK_IMPORT_ACTIVE_RUN_INDEX_KEY } from './zendesk-import-run.schema.js';
import type { ZendeskImportRunDoc } from './zendesk-import-run.schema.js';

const AGGREGATE_TYPE = 'ZendeskImportRun';

const startOf = (doc: ZendeskImportRunDoc['start']): ZendeskImportRunStart =>
  doc.kind === 'CURSOR' ? { kind: 'CURSOR', cursor: doc.cursor ?? '' } : { kind: 'START_TIME', startTime: doc.startTime ?? new Date(Number.NaN) };

const toAggregate = (doc: ZendeskImportRunDoc): ZendeskImportRun =>
  ZendeskImportRun.fromSnapshot({
    id: fromBinary(doc._id),
    version: doc.version,
    dryRun: doc.dryRun,
    includeClosed: doc.includeClosed,
    start: startOf(doc.start),
    cursor: doc.cursor,
    state: doc.state,
    phase: doc.phase,
    counters: { ...doc.counters, skipped: { ...doc.counters.skipped }, rejected: { ...doc.counters.rejected }, leftOut: { ...doc.counters.leftOut } },
    startedBy: doc.startedBy.kind === 'AGENT' && doc.startedBy.agentId !== null ? { kind: 'AGENT', agentId: fromBinary(doc.startedBy.agentId) } : { kind: 'SYSTEM' },
    cancelRequested: doc.cancelRequested,
    queuedAt: doc.queuedAt,
    startedAt: doc.startedAt,
    finishedAt: doc.finishedAt,
    failureReason: doc.failureReason as ZendeskImportRunFailureReason | null,
  });

function toDocument(s: ZendeskImportRunSnapshot): Omit<ZendeskImportRunDoc, 'version' | 'tenantId'> {
  return {
    _id: toBinary(s.id),
    dryRun: s.dryRun,
    includeClosed: s.includeClosed,
    start: s.start.kind === 'CURSOR' ? { kind: 'CURSOR', startTime: null, cursor: s.start.cursor } : { kind: 'START_TIME', startTime: s.start.startTime, cursor: null },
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
    failureReason: s.failureReason,
  };
}

/**
 * `zendesk_import_runs` (ADR-0079 §4) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the
 * version. The unique partial index on the tenant of the active runs is the one-active-run rule: its violation is `ZendeskImportRunAlreadyActiveError`.
 */
export class MongoZendeskImportRunRepository implements ZendeskImportRunRepository {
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
}
