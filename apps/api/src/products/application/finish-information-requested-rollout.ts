import type { InformationRequestedBackfill } from './ports/information-requested-backfill.js';

/** The scheduler task of the step, one per organization: its payload is empty. Never rename it (tasks are stored by it). */
export const FINISH_INFORMATION_REQUESTED_ROLLOUT_TASK = 'products.finish-information-requested-rollout';

/**
 * How long after the migration the step runs: as for `FINISH_NOTICE_RULE_ROLLOUT_DELAY_MS`, far past the time a process of the previous release (which cannot
 * start once the migration is recorded) takes to drain during the rolling update.
 */
export const FINISH_INFORMATION_REQUESTED_ROLLOUT_DELAY_MS = 3_600_000;

export interface FinishInformationRequestedRolloutDeps {
  readonly catalogs: InformationRequestedBackfill;
}

/**
 * ADR-0125 §5: finishes the rolling update of the INFORMATION_REQUESTED status in one organization, once no process of the previous release can run. A product
 * such a process created after migration 2026-11-30-001 has a catalog without the status, which this build refuses to load: it gets the status now. Idempotent.
 */
export class FinishInformationRequestedRollout {
  constructor(private readonly deps: FinishInformationRequestedRolloutDeps) {}

  async execute(): Promise<{ readonly added: number }> {
    return { added: await this.deps.catalogs.addToCatalogsLackingIt() };
  }
}
