import { AutomationRuleOrder } from '../../src/automations/domain/automation-rule-order.js';
import type { AutomationRuleOrderSnapshot } from '../../src/automations/domain/automation-rule-order.js';
import { AutomationRule } from '../../src/automations/domain/automation-rule.js';
import type { AutomationRuleSnapshot } from '../../src/automations/domain/automation-rule.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository } from '../../src/automations/domain/automation-rule.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

/** Same contract as the Mongo repository: a write conditional on the version; a deleted rule is removed. */
export class InMemoryAutomationRuleRepository implements AutomationRuleRepository {
  private readonly rows = new TenantRows<AutomationRuleSnapshot>();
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

  save(rule: AutomationRule): Promise<Result<void, ConcurrencyError>> {
    const snapshot = rule.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('AutomationRule', snapshot.id)));
    if (rule.isDeleted) this.rows.delete(snapshot.id);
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
