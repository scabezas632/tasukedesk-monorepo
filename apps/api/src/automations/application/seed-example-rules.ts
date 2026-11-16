import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { noticeRulesOf, productChangeNoticeRulesOf } from '../domain/automation-notice-rules.js';
import type { AutomationNoticeRuleSeeds, PrecreatedRule, ProductCustomerNotices } from '../domain/automation-notice-rules.js';
import { AutomationRuleOrder } from '../domain/automation-rule-order.js';
import { AUTO_CLOSE_SOLVED_EXAMPLE } from '../domain/automation-rule-examples.js';
import type { AutomationExampleSeeds } from '../domain/automation-rule-examples.js';
import { AutomationRule } from '../domain/automation-rule.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository } from '../domain/automation-rule.repository.js';
import type { AutomationProductNotices } from './ports/automation-product.directory.js';

export interface SeedExampleRulesCommand {
  readonly tenantId: TenantId;
  readonly productId: string;
}

export interface SeedExampleRulesDeps {
  readonly rules: AutomationRuleRepository;
  readonly orders: AutomationRuleOrderRepository;
  readonly seeds: AutomationExampleSeeds;
  /** The marks of the pre-created notice rules (ADR-0085 §9), apart from the example's. */
  readonly noticeSeeds: AutomationNoticeRuleSeeds;
  readonly products: AutomationProductNotices;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
}

/**
 * Gives a new product the rules every product starts with, as the system, in one unit of work with their marks:
 *
 * - ADR-0085 §9: the acknowledgement and the escalation notice as pre-created rules, FIRST in its list (an earlier «stop» never blocks them), on or off and
 *   with the text the product has (a new product has none configured: off, with the suggested text in its customer's language);
 * - ADR-0095 sections 6 and 10: «Aviso al mover» and «Aviso al dividir», ON, right after the escalation notice (first when the list holds neither earlier
 *   notice rule), with the suggested texts in its customer's language; a product seeded before them gets them alone, and they are added to its mark;
 * - ADR-0085 §8: the example «Cerrar los resueltos tras 4 días», DISABLED and last.
 *
 * Each group has its own mark, which outlives its rules: a product marked gets nothing of that group again, so a redelivered event changes nothing and a rule
 * the admin deleted never comes back. The existing products get both from organization migrations that keep the same marks.
 *
 * A product whose notices cannot be read (none in the organization of the context) is skipped whole with a warning: no rule and no mark, never a rule of a
 * product the organization does not have. Throwing instead would fail its event on every redelivery and stop the post-rollout step's other products.
 */
export class SeedExampleRules {
  constructor(private readonly deps: SeedExampleRulesDeps) {}

  async execute(command: SeedExampleRulesCommand): Promise<void> {
    const productId = canonicalUuid(command.productId);
    if (productId === undefined) throw new Error('A product is seeded by its id'); // the event's contract has one
    const outcome = await this.deps.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => {
      const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'automation-examples' } });
      const { noticeSeeds } = this.deps;
      const seeded = await noticeSeeds.isSeeded(productId);
      const changeSeeded = seeded && (await noticeSeeds.hasProductChangeRules(productId));
      const product = seeded && changeSeeded ? undefined : await this.deps.products.customerNoticesOf(productId);
      if (product !== undefined && product.isNone()) {
        this.deps.logger.warn('automation_seed_product_not_found', { productId });
        return Ok(undefined);
      }
      const read: ProductCustomerNotices | undefined = product?.unwrap();
      const notices = seeded || read === undefined ? undefined : noticeRuleAggregatesOf(productId, read, ctx);
      const changes = changeSeeded || read === undefined ? undefined : productChangeAggregatesOf(productId, read, ctx);
      const example = (await this.deps.seeds.isSeeded(productId)) ? undefined : createRule(productId, { enabled: false, definition: AUTO_CLOSE_SOLVED_EXAMPLE }, ctx);
      if (example === undefined && notices === undefined && changes === undefined) return Ok(undefined);
      const order = (await this.deps.orders.findByProduct(productId)).unwrapOr(AutomationRuleOrder.empty(productId));
      if (notices !== undefined) order.prepend([notices.acknowledgement.id, notices.escalationNotice.id]);
      if (changes !== undefined) {
        const earlier = notices === undefined ? await noticeSeeds.seededRulesOf(productId) : { acknowledgementRuleId: notices.acknowledgement.id, escalationNoticeRuleId: notices.escalationNotice.id };
        order.insertAfter(earlier === undefined ? [] : [earlier.acknowledgementRuleId, earlier.escalationNoticeRuleId], [changes.moveNotice.id, changes.splitNotice.id]);
      }
      if (example !== undefined) order.append(example.id);
      const savedOrder = await this.deps.orders.save(order);
      if (savedOrder.isErr()) return savedOrder;
      for (const rule of [notices?.acknowledgement, notices?.escalationNotice, changes?.moveNotice, changes?.splitNotice, example]) {
        if (rule === undefined) continue;
        const saved = await this.deps.rules.save(rule);
        if (saved.isErr()) return saved;
      }
      if (notices !== undefined) await noticeSeeds.markSeeded(productId, { acknowledgementRuleId: notices.acknowledgement.id, escalationNoticeRuleId: notices.escalationNotice.id }, ctx.now);
      if (changes !== undefined) await noticeSeeds.markProductChangeSeeded(productId, { moveNoticeRuleId: changes.moveNotice.id, splitNoticeRuleId: changes.splitNotice.id }, ctx.now);
      if (example !== undefined) await this.deps.seeds.markSeeded(productId, example.id, ctx.now);
      return Ok(undefined);
    });
    // An admin created a rule of the product meanwhile: thrown, so the event is handled again on the order as it is then.
    if (outcome.isErr()) throw outcome.unwrapErr();
  }

}

function noticeRuleAggregatesOf(productId: string, notices: ProductCustomerNotices, ctx: DomainContext): { readonly acknowledgement: AutomationRule; readonly escalationNotice: AutomationRule } {
  const rules = noticeRulesOf(notices);
  return { acknowledgement: createRule(productId, rules.acknowledgement, ctx), escalationNotice: createRule(productId, rules.escalationNotice, ctx) };
}

function productChangeAggregatesOf(productId: string, notices: ProductCustomerNotices, ctx: DomainContext): { readonly moveNotice: AutomationRule; readonly splitNotice: AutomationRule } {
  const rules = productChangeNoticeRulesOf(notices.customerLanguage);
  return { moveNotice: createRule(productId, rules.moveNotice, ctx), splitNotice: createRule(productId, rules.splitNotice, ctx) };
}

/** A rule every product starts with: one that is invalid is a bug of ours (the example, or a template the products context already parsed), never input. */
function createRule(productId: string, rule: PrecreatedRule, ctx: DomainContext): AutomationRule {
  const created = AutomationRule.create({ productId, enabled: rule.enabled, ...rule.definition }, ctx);
  if (created.isErr()) throw new Error(`A pre-created rule is invalid: ${created.unwrapErr().code}`);
  return created.unwrap();
}
