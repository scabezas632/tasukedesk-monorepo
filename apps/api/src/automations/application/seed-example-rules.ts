import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { AutomationRuleOrder } from '../domain/automation-rule-order.js';
import { AUTO_CLOSE_SOLVED_EXAMPLE } from '../domain/automation-rule-examples.js';
import type { AutomationExampleSeeds } from '../domain/automation-rule-examples.js';
import { AutomationRule } from '../domain/automation-rule.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository } from '../domain/automation-rule.repository.js';

export interface SeedExampleRulesCommand {
  readonly tenantId: TenantId;
  readonly productId: string;
}

export interface SeedExampleRulesDeps {
  readonly rules: AutomationRuleRepository;
  readonly orders: AutomationRuleOrderRepository;
  readonly seeds: AutomationExampleSeeds;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/**
 * ADR-0085 §8: gives a new product its example rule, «Cerrar los resueltos tras 4 días», DISABLED and last in its list, as the system, and marks the product
 * as seeded, all in one unit of work. A product already marked gets nothing, so a redelivered event changes nothing and an example the admin deleted never
 * comes back. The existing products get it from an organization migration that keeps the same mark.
 */
export class SeedExampleRules {
  constructor(private readonly deps: SeedExampleRulesDeps) {}

  async execute(command: SeedExampleRulesCommand): Promise<void> {
    const productId = canonicalUuid(command.productId);
    if (productId === undefined) throw new Error('A product is seeded by its id'); // the event's contract has one
    const outcome = await this.deps.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => {
      if (await this.deps.seeds.isSeeded(productId)) return Ok(undefined);
      const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'automation-examples' } });
      const created = AutomationRule.create({ productId, enabled: false, ...AUTO_CLOSE_SOLVED_EXAMPLE }, ctx);
      if (created.isErr()) throw new Error(`The example rule is invalid: ${created.unwrapErr().code}`); // a bug of the example, never input
      const rule = created.unwrap();
      const order = (await this.deps.orders.findByProduct(productId)).unwrapOr(AutomationRuleOrder.empty(productId));
      order.append(rule.id);
      const savedOrder = await this.deps.orders.save(order);
      if (savedOrder.isErr()) return savedOrder;
      const savedRule = await this.deps.rules.save(rule);
      if (savedRule.isErr()) return savedRule;
      await this.deps.seeds.markSeeded(productId, rule.id, ctx.now);
      return Ok(undefined);
    });
    // An admin created a rule of the product meanwhile: thrown, so the event is handled again on the order as it is then.
    if (outcome.isErr()) throw outcome.unwrapErr();
  }
}
