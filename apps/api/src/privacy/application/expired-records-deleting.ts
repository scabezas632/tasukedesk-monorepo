import type { RetentionCuts } from '../domain/data-retention.js';
import type { ExpiredRecords } from './ports/expired-records.js';
import type { RetentionStep, RetentionStepInput, RetentionStepOutcome } from './retention-applying.js';

/** How many are deleted together: they are small, and there may be years of them the first day. */
export const RECORD_BATCH = 10_000;

const CUT = { EVENTS: (cuts: RetentionCuts) => cuts.eventsBefore, AUDIT: (cuts: RetentionCuts) => cuts.auditBefore } as const;

/** ADR-0191 §6: the events already delivered, and the audit trail. They hold only ids, but the one of a contact still gathers the facts of one person. */
export class DeleteExpiredRecords implements RetentionStep {
  constructor(
    readonly kind: keyof typeof CUT,
    private readonly records: ExpiredRecords,
    private readonly batch = RECORD_BATCH,
  ) {}

  async run({ cuts }: RetentionStepInput): Promise<RetentionStepOutcome> {
    const deleted = await this.records.deleteBefore(CUT[this.kind](cuts), this.batch);
    return { deleted, more: deleted === this.batch };
  }
}
