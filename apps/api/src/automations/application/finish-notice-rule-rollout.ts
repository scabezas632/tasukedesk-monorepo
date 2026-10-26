import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { PendingAutomationRules } from '../domain/automation-rule.repository.js';
import type { AutomationProductList } from './ports/automation-product.directory.js';
import type { SeedExampleRules } from './seed-example-rules.js';

/** The scheduler task of the step, one per organization: its payload is empty. Never rename it (tasks are stored by it). */
export const FINISH_NOTICE_RULE_ROLLOUT_TASK = 'automations.finish-notice-rule-rollout';

/**
 * How long after the migration the step runs. The previous release (v0.5.0) cannot start once the migration is recorded (it refuses a newer database), so
 * its processes only drain: with the chart's rolling update (maxUnavailable 0) an old pod is stopped once a new one is ready and is gone within its
 * terminationGracePeriodSeconds (50 s), and a new pod that is not ready within its startup budget (5 min) is restarted. An hour is far past both.
 */
export const FINISH_NOTICE_RULE_ROLLOUT_DELAY_MS = 3_600_000;

export interface FinishNoticeRuleRolloutCommand {
  readonly tenantId: TenantId;
}

export interface FinishNoticeRuleRolloutDeps {
  readonly products: AutomationProductList;
  readonly seed: Pick<SeedExampleRules, 'execute'>;
  readonly pending: PendingAutomationRules;
}

/**
 * ADR-0085 §9: finishes the rolling update of the pre-created notice rules in one organization, once no process of the previous release can run:
 *
 * 1. Every product gets what a new product gets (`SeedExampleRules`, idempotent by its marks, so a rule an admin deleted never comes back): a product created
 *    on a process of the previous release after the migration had nobody to seed it (that process has no such handler, and the event it claimed was
 *    delivered to its handlers only).
 * 2. The rules pending activation become plain enabled rules. Until then this release already runs them and the previous one never does.
 *
 * Idempotent: a run that fails half way runs again whole. A product whose seeding fails (an admin reordering its rules meanwhile, a fault) never stops the
 * others nor the activation: it is counted in `failed`, and a run with failures is run again (the task handler retries it) instead of completing.
 */
export class FinishNoticeRuleRollout {
  constructor(private readonly deps: FinishNoticeRuleRolloutDeps) {}

  async execute(command: FinishNoticeRuleRolloutCommand): Promise<{ readonly products: number; readonly activated: number; readonly failed: number }> {
    const productIds = await this.deps.products.productIds();
    let failed = 0;
    for (const productId of productIds) {
      try {
        await this.deps.seed.execute({ tenantId: command.tenantId, productId });
      } catch {
        failed += 1; // the run is retried whole: the next one seeds it from its marks
      }
    }
    const activated = await this.deps.pending.activatePending();
    return { products: productIds.length, activated, failed };
  }
}
