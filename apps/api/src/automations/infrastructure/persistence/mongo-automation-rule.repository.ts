import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { AutomationRuleOrder } from '../../domain/automation-rule-order.js';
import type { AutomationRule } from '../../domain/automation-rule.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository } from '../../domain/automation-rule.repository.js';
import { toAggregate, toDocument } from './automation-rule.mapper.js';
import type { AutomationRuleDoc, AutomationRuleOrderDoc } from './automation-rule.schema.js';

const RULE = 'AutomationRule';
const ORDER = 'AutomationRuleOrder';

/** `automation_rules` (ADR-0085) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version. */
export class MongoAutomationRuleRepository implements AutomationRuleRepository {
  constructor(
    private readonly rules: TenantScopedCollection<AutomationRuleDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<AutomationRule>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.rules.findOne({ _id: toBinary(canonical) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async listByProduct(productId: string): Promise<AutomationRule[]> {
    const product = canonicalUuid(productId);
    if (product === undefined) return [];
    return (await this.rules.find({ productId: toBinary(product) })).map(toAggregate);
  }

  save(rule: AutomationRule): Promise<Result<void, ConcurrencyError>> {
    if (rule.isDeleted) return this.remove(rule);
    return this.writer.saveAggregate(this.rules, rule, { aggregateType: RULE, document: toDocument(rule.toSnapshot()) });
  }

  /** The definitive delete (ADR-0085 §7): the record goes, conditional on the version it was loaded with, and its event is written in the same transaction. */
  private async remove(rule: AutomationRule): Promise<Result<void, ConcurrencyError>> {
    const events = rule.peekEvents();
    const outcome = await this.writer.atomically(async (): Promise<Result<void, ConcurrencyError>> => {
      const { deletedCount } = await this.rules.deleteOne({ _id: toBinary(rule.id), version: rule.version });
      if (deletedCount === 0) return Err(new ConcurrencyError(RULE, rule.id));
      await this.writer.record(events);
      return Ok(undefined);
    });
    if (outcome.isOk()) rule.acknowledgeEvents(events);
    return outcome;
  }
}

/** `automation_rule_orders`: one list per product, keyed by the product id, behind the tenant chokepoint, conditional on the version (ADR-0085 §4, §7). */
export class MongoAutomationRuleOrderRepository implements AutomationRuleOrderRepository {
  constructor(
    private readonly orders: TenantScopedCollection<AutomationRuleOrderDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findByProduct(productId: string): Promise<Option<AutomationRuleOrder>> {
    const product = canonicalUuid(productId);
    if (product === undefined) return None;
    const doc = await this.orders.findOne({ _id: toBinary(product) });
    return doc === null ? None : Some(AutomationRuleOrder.fromSnapshot({ productId: fromBinary(doc._id), version: doc.version, ruleIds: doc.ruleIds.map((id) => fromBinary(id)) }));
  }

  save(order: AutomationRuleOrder): Promise<Result<void, ConcurrencyError>> {
    const s = order.toSnapshot();
    return this.writer.saveAggregate(this.orders, order, { aggregateType: ORDER, document: { _id: toBinary(s.productId), ruleIds: s.ruleIds.map(toBinary) } });
  }
}
