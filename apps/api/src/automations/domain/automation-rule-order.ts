import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { AutomationRuleOrderMismatchError } from './automation-rule.errors.js';

/** Ids are canonical inside (lower case): another spelling of the same id is the same rule, so an entry never outlives its rule. */
const canonical = (id: string): string => canonicalUuid(id) ?? id;

export const AUTOMATION_RULES_REORDERED = 'automations.rules-reordered';

export interface AutomationRuleOrderSnapshot {
  /** The product's: one list per product, so its id is the product's (like its status catalog and topic tree). */
  productId: string;
  version: number;
  /** Every rule of the product, first to last: the order rules apply in (ADR-0085 §4). */
  ruleIds: string[];
}

/**
 * ADR-0085 §4, §7: the ordered list of a product's rules, its own aggregate. The order is ONE fact of the product, not a field of each rule, so it is changed as
 * a whole (the admin sends the full list with the version they saw) and a concurrent reorder or a rule created meanwhile is a conflict rather than a
 * silent mix of two orders. A rule's position is its index here. Creating and deleting a rule append it and take it out in the same unit of work; only a
 * reorder is announced, by the product id (who did it is the envelope's actor).
 */
export class AutomationRuleOrder extends AggregateRoot<string> {
  private constructor(private ids: string[], version: number, productId: string) {
    super(productId, version);
  }

  /** A product with no rules yet: nothing is stored until its first rule is. */
  static empty(productId: string): AutomationRuleOrder {
    return new AutomationRuleOrder([], 0, canonical(productId));
  }

  static fromSnapshot(snapshot: AutomationRuleOrderSnapshot): AutomationRuleOrder {
    return new AutomationRuleOrder(snapshot.ruleIds.map(canonical), snapshot.version, canonical(snapshot.productId));
  }

  get productId(): string {
    return this.id;
  }

  get ruleIds(): string[] {
    return [...this.ids];
  }

  /** From 0, the first rule; `undefined` for a rule the list does not hold. */
  positionOf(ruleId: string): number | undefined {
    const index = this.ids.indexOf(canonical(ruleId));
    return index === -1 ? undefined : index;
  }

  /** A new rule goes last, by any letter case of its id. Idempotent. */
  append(ruleId: string): void {
    const id = canonical(ruleId);
    if (!this.ids.includes(id)) this.ids = [...this.ids, id];
  }

  /** Rules that go first, in this order, ahead of every other (the pre-created notice rules, ADR-0085 §9); one the list holds already stays where it is. */
  prepend(ruleIds: readonly string[]): void {
    const ids = [...new Set(ruleIds.map(canonical))].filter((id) => !this.ids.includes(id));
    this.ids = [...ids, ...this.ids];
  }

  /**
   * Rules that go right after the last of `anchorIds` the list holds, in this order, or first when it holds none of them (the pre-created notices of ADR-0095
   * after the earlier ones of ADR-0085 §9); one the list holds already stays where it is.
   */
  insertAfter(anchorIds: readonly string[], ruleIds: readonly string[]): void {
    const ids = [...new Set(ruleIds.map(canonical))].filter((id) => !this.ids.includes(id));
    const anchors = new Set(anchorIds.map(canonical));
    const at = this.ids.reduce((last, id, index) => (anchors.has(id) ? index + 1 : last), 0);
    this.ids = [...this.ids.slice(0, at), ...ids, ...this.ids.slice(at)];
  }

  /** A deleted rule leaves the list, by any letter case of its id; the others keep their order. Idempotent. */
  remove(ruleId: string): void {
    const id = canonical(ruleId);
    this.ids = this.ids.filter((kept) => kept !== id);
  }

  /** The new order, whole: every rule of the list exactly once and nothing else (any letter case of the ids). Changes and records nothing when it is the same. */
  reorder(ruleIds: readonly string[], ctx: DomainContext): Result<void, AutomationRuleOrderMismatchError> {
    const next = ruleIds.map((id) => canonicalUuid(id));
    const valid = next.length === this.ids.length && new Set(next).size === next.length && next.every((id) => id !== undefined && this.ids.includes(id));
    if (!valid) return Err(new AutomationRuleOrderMismatchError());
    const ordered = next as string[];
    if (ordered.every((id, index) => this.ids[index] === id)) return Ok(undefined);
    this.ids = ordered;
    this.record(eventOf(AUTOMATION_RULES_REORDERED, { type: 'AutomationRuleOrder', id: this.id, productId: this.id }, { productId: this.id }, ctx));
    return Ok(undefined);
  }

  toSnapshot(): AutomationRuleOrderSnapshot {
    return { productId: this.id, version: this.version, ruleIds: [...this.ids] };
  }
}
