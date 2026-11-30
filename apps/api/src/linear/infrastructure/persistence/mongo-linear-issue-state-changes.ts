import { Schema } from 'mongoose';
import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { LINEAR_ISSUE_STATE_CHANGE_RETENTION_SECONDS } from '../../application/ports/linear-issue-state-changes.js';
import type { LinearIssueStateChangeOutcome, LinearIssueStateChangeRecord, LinearIssueStateChanges } from '../../application/ports/linear-issue-state-changes.js';

export const LINEAR_ISSUE_STATE_CHANGES_COLLECTION = 'linear_issue_state_changes';
/** The Mongoose model name of the collection, one spelling for its registration and its lookup. */
export const LINEAR_ISSUE_STATE_CHANGE_MODEL = 'LinearIssueStateChange';

const OUTCOMES: readonly LinearIssueStateChangeOutcome[] = ['APPLIED', 'REFUSED', 'AUTHOR_UNMAPPED'];

/** One change of an issue's state Tasuke acted on (ADR-0124 §6): ids, the key and the outcome. Never who made it. */
export interface LinearIssueStateChangeDoc {
  tenantId: Binary;
  key: string;
  ticketId: Binary;
  linearIssueId: string;
  linearStateId: string;
  outcome: LinearIssueStateChangeOutcome;
  recordedAt: Date;
}

export const LinearIssueStateChangeSchema = new Schema<LinearIssueStateChangeDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    key: { type: String, required: true, maxlength: 256 },
    ticketId: { type: Schema.Types.UUID, required: true },
    linearIssueId: { type: String, required: true },
    linearStateId: { type: String, required: true },
    outcome: { type: String, required: true, enum: OUTCOMES },
    recordedAt: { type: Date, required: true },
  },
  { collection: LINEAR_ISSUE_STATE_CHANGES_COLLECTION, versionKey: false, timestamps: false },
);
// One record per organization and change: the loser of two runs racing on one change fails here, and its unit of work (the move or the note) rolls back.
LinearIssueStateChangeSchema.index({ tenantId: 1, key: 1 }, { unique: true, name: 'linear_issue_state_changes_one_per_change' });
LinearIssueStateChangeSchema.index({ recordedAt: 1 }, { expireAfterSeconds: LINEAR_ISSUE_STATE_CHANGE_RETENTION_SECONDS });

/** `LinearIssueStateChanges` behind the tenant chokepoint; `record` joins the unit of work it is called in. */
export class MongoLinearIssueStateChanges implements LinearIssueStateChanges {
  constructor(private readonly changes: TenantScopedCollection<LinearIssueStateChangeDoc>) {}

  async find(key: string): Promise<Option<LinearIssueStateChangeRecord>> {
    const doc = await this.changes.findOne({ key });
    if (doc === null) return None;
    return Some({ key: doc.key, ticketId: fromBinary(doc.ticketId), linearIssueId: doc.linearIssueId, linearStateId: doc.linearStateId, outcome: doc.outcome, recordedAt: doc.recordedAt });
  }

  async record(change: LinearIssueStateChangeRecord): Promise<Result<void, ConcurrencyError>> {
    try {
      await this.changes.create([{ key: change.key, ticketId: toBinary(change.ticketId), linearIssueId: change.linearIssueId, linearStateId: change.linearStateId, outcome: change.outcome, recordedAt: change.recordedAt }]);
      return Ok(undefined);
    } catch (error) {
      if (isDuplicateKey(error)) return Err(new ConcurrencyError('LinearIssueStateChange', change.key)); // the uniqueness is (tenantId, key): the key names what collided
      throw error;
    }
  }
}
