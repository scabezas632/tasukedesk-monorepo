import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { AutomationRuleOrder } from '../../domain/automation-rule-order.js';
import type { AutomationRule } from '../../domain/automation-rule.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository, DeletedAutomationRuleLabel, PendingAutomationRules } from '../../domain/automation-rule.repository.js';
import { toAggregate, toDocument } from './automation-rule.mapper.js';
import { PENDING_ACTIVATION } from './automation-rule.schema.js';
import type { AutomationRuleDoc, AutomationRuleOrderDoc, AutomationRuleTombstoneDoc } from './automation-rule.schema.js';

const RULE = 'AutomationRule';
const ORDER = 'AutomationRuleOrder';

/**
 * `automation_rules` (ADR-0085) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version. A
 * delete leaves a tombstone in `automation_rule_tombstones` in the same transaction (§5).
 */
export class MongoAutomationRuleRepository implements AutomationRuleRepository {
  constructor(
    private readonly rules: TenantScopedCollection<AutomationRuleDoc>,
    private readonly writer: AggregateWriter,
    private readonly tombstones: TenantScopedCollection<AutomationRuleTombstoneDoc>,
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

  async listDeletedLabels(productId: string): Promise<DeletedAutomationRuleLabel[]> {
    const product = canonicalUuid(productId);
    if (product === undefined) return [];
    const docs = await this.tombstones.find({ productId: toBinary(product) }, { projection: { _id: 1, name: 1 }, sort: { deletedAt: 1, _id: 1 } });
    return docs.map((doc) => ({ id: fromBinary(doc._id), name: doc.name }));
  }

  /**
   * A rule pending activation (ADR-0085 §9) stays in the form the previous release ignores while it is saved still enabled, and stops being pending once it
   * is turned off. Read at the version the save is conditional on: the activation moves the version, so a save loaded before it conflicts.
   */
  async save(rule: AutomationRule): Promise<Result<void, ConcurrencyError>> {
    if (rule.isDeleted) return this.remove(rule);
    const document = toDocument(rule.toSnapshot());
    const pending = rule.version > 0 && (await this.rules.findOne({ _id: toBinary(rule.id), version: rule.version, activation: PENDING_ACTIVATION }, { projection: { _id: 1 } })) !== null;
    const stored = pending ? { ...document, enabled: false, ...(rule.enabled ? {} : { activation: null }) } : document;
    return this.writer.saveAggregate(this.rules, rule, { aggregateType: RULE, document: stored });
  }

  /**
   * The definitive delete (ADR-0085 §7): the record goes, conditional on the version it was loaded with; its tombstone (id, product, name, §5) and its event are
   * written in the same transaction, so a delete that fails leaves neither.
   */
  private async remove(rule: AutomationRule): Promise<Result<void, ConcurrencyError>> {
    const events = rule.peekEvents();
    const { productId, name } = rule.toSnapshot();
    const deletedAt = events.at(-1)?.occurredAt ?? new Date();
    const outcome = await this.writer.atomically(async (): Promise<Result<void, ConcurrencyError>> => {
      const { deletedCount } = await this.rules.deleteOne({ _id: toBinary(rule.id), version: rule.version });
      if (deletedCount === 0) return Err(new ConcurrencyError(RULE, rule.id));
      await this.tombstones.create([{ _id: toBinary(rule.id), productId: toBinary(productId), name, deletedAt }]);
      await this.writer.record(events);
      return Ok(undefined);
    });
    if (outcome.isOk()) rule.acknowledgeEvents(events);
    return outcome;
  }
}

/**
 * ADR-0085 §9, after the rolling update: every rule of the tenant pending activation becomes a plain enabled rule, at a new version (no event: nothing
 * changes for this release, which already ran it). Idempotent; the number activated.
 */
export class MongoPendingAutomationRules implements PendingAutomationRules {
  constructor(private readonly rules: TenantScopedCollection<AutomationRuleDoc>) {}

  async activatePending(): Promise<number> {
    const { matchedCount } = await this.rules.updateMany({ activation: PENDING_ACTIVATION, enabled: false }, { $set: { enabled: true }, $unset: { activation: '' }, $inc: { version: 1 } });
    return matchedCount;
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
