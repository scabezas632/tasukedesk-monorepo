import { AutomationRuleOrder } from '../../src/automations/domain/automation-rule-order.js';
import type { AutomationRuleOrderSnapshot } from '../../src/automations/domain/automation-rule-order.js';
import type { AutomationExampleSeeds } from '../../src/automations/domain/automation-rule-examples.js';
import type { AutomationNoticeRuleSeeds, ProductChangeNoticeRules, SeededNoticeRules } from '../../src/automations/domain/automation-notice-rules.js';
import { AutomationRule } from '../../src/automations/domain/automation-rule.js';
import type { AutomationRuleSnapshot } from '../../src/automations/domain/automation-rule.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository, DeletedAutomationRuleLabel } from '../../src/automations/domain/automation-rule.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

/** Same contract as the Mongo repository: a write conditional on the version; a deleted rule is removed. */
export class InMemoryAutomationRuleRepository implements AutomationRuleRepository {
  private readonly rows = new TenantRows<AutomationRuleSnapshot>();
  /** What a delete leaves (ADR-0085 §5), written with it, as the Mongo store does in one transaction. */
  private readonly tombstones = new TenantRows<{ id: string; productId: string; name: string; deletedAt: Date }>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<AutomationRule>> {
    const canonical = canonicalUuid(id);
    const row = canonical === undefined ? undefined : this.rows.get(canonical);
    return Promise.resolve(row === undefined ? None : Some(AutomationRule.fromSnapshot(row)));
  }

  listByProduct(productId: string): Promise<AutomationRule[]> {
    const product = canonicalUuid(productId);
    return Promise.resolve(this.rows.values().filter((row) => row.productId === product).map((row) => AutomationRule.fromSnapshot(row)));
  }

  listDeletedLabels(productId: string): Promise<DeletedAutomationRuleLabel[]> {
    const product = canonicalUuid(productId);
    const rows = this.tombstones.values().filter((row) => row.productId === product);
    rows.sort((a, b) => a.deletedAt.getTime() - b.deletedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return Promise.resolve(rows.map(({ id, name }) => ({ id, name })));
  }

  save(rule: AutomationRule): Promise<Result<void, ConcurrencyError>> {
    const snapshot = rule.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('AutomationRule', snapshot.id)));
    if (rule.isDeleted) {
      this.rows.delete(snapshot.id);
      this.tombstones.set(snapshot.id, { id: snapshot.id, productId: snapshot.productId, name: snapshot.name, deletedAt: rule.peekEvents().at(-1)?.occurredAt ?? new Date() });
    }
    else this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...rule.pullEvents());
    return Promise.resolve(Ok(undefined));
  }
}

/** Same contract as the Mongo repository: one list per product, written conditional on its version (0: new). */
export class InMemoryAutomationRuleOrderRepository implements AutomationRuleOrderRepository {
  private readonly rows = new TenantRows<AutomationRuleOrderSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findByProduct(productId: string): Promise<Option<AutomationRuleOrder>> {
    const product = canonicalUuid(productId);
    const row = product === undefined ? undefined : this.rows.get(product);
    return Promise.resolve(row === undefined ? None : Some(AutomationRuleOrder.fromSnapshot(row)));
  }

  save(order: AutomationRuleOrder): Promise<Result<void, ConcurrencyError>> {
    const snapshot = order.toSnapshot();
    if ((this.rows.get(snapshot.productId)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('AutomationRuleOrder', snapshot.productId)));
    this.rows.set(snapshot.productId, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...order.pullEvents());
    return Promise.resolve(Ok(undefined));
  }
}

/** Same contract as the Mongo store: one mark per product; a second one is a fault. */
export class InMemoryAutomationExampleSeeds implements AutomationExampleSeeds {
  private readonly rows = new TenantRows<{ ruleId: string; seededAt: Date }>();

  isSeeded(productId: string): Promise<boolean> {
    const product = canonicalUuid(productId);
    return Promise.resolve(product !== undefined && this.rows.get(product) !== undefined);
  }

  markSeeded(productId: string, ruleId: string, at: Date): Promise<void> {
    const product = canonicalUuid(productId) ?? productId;
    if (this.rows.get(product) !== undefined) return Promise.reject(new Error('E11000 duplicate key: automation example seed'));
    this.rows.set(product, { ruleId, seededAt: at });
    return Promise.resolve();
  }
}

/** Same contract as the Mongo store: one mark per product with its notice rules; a second one is a fault. */
export class InMemoryAutomationNoticeRuleSeeds implements AutomationNoticeRuleSeeds {
  private readonly rows = new TenantRows<{ rules: SeededNoticeRules; seededAt: Date; productChange?: ProductChangeNoticeRules }>();

  isSeeded(productId: string): Promise<boolean> {
    const product = canonicalUuid(productId);
    return Promise.resolve(product !== undefined && this.rows.get(product) !== undefined);
  }

  markSeeded(productId: string, rules: SeededNoticeRules, at: Date): Promise<void> {
    const product = canonicalUuid(productId) ?? productId;
    if (this.rows.get(product) !== undefined) return Promise.reject(new Error('E11000 duplicate key: automation notice rule seed'));
    this.rows.set(product, { rules: { acknowledgementRuleId: canonicalUuid(rules.acknowledgementRuleId) ?? rules.acknowledgementRuleId, escalationNoticeRuleId: canonicalUuid(rules.escalationNoticeRuleId) ?? rules.escalationNoticeRuleId }, seededAt: at });
    return Promise.resolve();
  }

  seededRulesOf(productId: string): Promise<SeededNoticeRules | undefined> {
    const product = canonicalUuid(productId);
    const row = product === undefined ? undefined : this.rows.get(product);
    return Promise.resolve(row === undefined ? undefined : { ...row.rules });
  }

  hasProductChangeRules(productId: string): Promise<boolean> {
    const product = canonicalUuid(productId);
    return Promise.resolve(product !== undefined && this.rows.get(product)?.productChange !== undefined);
  }

  markProductChangeSeeded(productId: string, rules: ProductChangeNoticeRules): Promise<void> {
    const product = canonicalUuid(productId) ?? productId;
    const row = this.rows.get(product);
    if (row === undefined || row.productChange !== undefined) return Promise.reject(new Error('The product has no mark, or its mark names them already'));
    this.rows.set(product, { ...row, productChange: { moveNoticeRuleId: canonicalUuid(rules.moveNoticeRuleId) ?? rules.moveNoticeRuleId, splitNoticeRuleId: canonicalUuid(rules.splitNoticeRuleId) ?? rules.splitNoticeRuleId } });
    return Promise.resolve();
  }
}
