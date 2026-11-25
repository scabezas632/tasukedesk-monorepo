import type {
  CustomFieldIdRewrite,
  CustomFieldOptionType,
  CustomFieldUnificationAutomations,
  CustomFieldUnificationTickets,
} from '../../src/products/application/ports/custom-field-unification-stores.js';
import { Ok } from '../../src/shared/kernel/result.js';
import type { Result } from '../../src/shared/kernel/result.js';
import type { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';

export interface StoredTicketValue {
  fieldId: string;
  key: string;
  value: string | number | boolean | string[];
}

/** A ticket that already holds `to` keeps that value and loses the one of `from`; otherwise the value of `from` names `to` and its key (the port's rule). */
const rewritten = (values: readonly StoredTicketValue[], rewrite: CustomFieldIdRewrite): StoredTicketValue[] =>
  values.some((v) => v.fieldId === rewrite.to)
    ? values.filter((v) => v.fieldId !== rewrite.from)
    : values.map((v) => (v.fieldId === rewrite.from ? { ...v, fieldId: rewrite.to, key: rewrite.key } : v));

/** The tickets of one tenant as the unification sees them: values by ticket. `beforeBatch` lets a test write a ticket between two batches. */
export class InMemoryCustomFieldUnificationTickets implements CustomFieldUnificationTickets {
  readonly tickets = new Map<string, StoredTicketValue[]>();
  readonly batches: number[] = [];
  /** The merges recorded at the switch: a product field's id and the organization field it went into. */
  readonly merges = new Map<string, CustomFieldIdRewrite>();
  beforeBatch: (() => void) | undefined;

  /** The product of a ticket, when a test gives one; a ticket without one belongs to every product (the run specs hold the tickets of one product). */
  readonly products = new Map<string, string>();

  hold(ticketId: string, values: StoredTicketValue[], productId?: string): void {
    this.tickets.set(ticketId, values.map((v) => ({ ...v })));
    if (productId !== undefined) this.products.set(ticketId, productId);
  }

  private ofProduct(ticketId: string, productId: string): boolean {
    const product = this.products.get(ticketId);
    return product === undefined || product === productId;
  }

  countHoldingIn(productId: string, fieldId: string): Promise<number> {
    return Promise.resolve([...this.tickets.entries()].filter(([id, values]) => this.ofProduct(id, productId) && values.some((v) => v.fieldId === fieldId)).length);
  }

  rewriteProductBatch(productId: string, rewrite: CustomFieldIdRewrite, limit: number): Promise<number> {
    this.beforeBatch?.();
    const holding = [...this.tickets.entries()].filter(([id, values]) => this.ofProduct(id, productId) && values.some((v) => v.fieldId === rewrite.from)).slice(0, limit);
    for (const [id, values] of holding) this.tickets.set(id, rewritten(values, rewrite));
    this.batches.push(holding.length);
    return Promise.resolve(holding.length);
  }

  countHolding(fieldId: string): Promise<number> {
    return Promise.resolve([...this.tickets.values()].filter((values) => values.some((v) => v.fieldId === fieldId)).length);
  }

  holdsValueOutside(fieldId: string, type: CustomFieldOptionType, values: readonly string[]): Promise<boolean> {
    const outside = (v: StoredTicketValue): boolean => (type === 'SELECT' ? !values.includes(String(v.value)) : Array.isArray(v.value) && v.value.some((item) => !values.includes(item)));
    return Promise.resolve([...this.tickets.values()].some((ticket) => ticket.some((v) => v.fieldId === fieldId && outside(v))));
  }

  rewriteBatch(rewrite: CustomFieldIdRewrite, limit: number): Promise<number> {
    this.beforeBatch?.();
    const holding = [...this.tickets.entries()].filter(([, values]) => values.some((v) => v.fieldId === rewrite.from)).slice(0, limit);
    for (const [id, values] of holding) this.tickets.set(id, rewritten(values, rewrite));
    this.batches.push(holding.length);
    return Promise.resolve(holding.length);
  }

  recordMerge(rewrite: CustomFieldIdRewrite): Promise<void> {
    this.merges.set(rewrite.from, { ...rewrite });
    return Promise.resolve();
  }
}

/** The automation rules of the products, by product: the field ids their CUSTOM_FIELD conditions name. */
export class InMemoryCustomFieldUnificationAutomations implements CustomFieldUnificationAutomations {
  readonly rules = new Map<string, string[][]>();

  rewriteConditions(productId: string, rewrite: CustomFieldIdRewrite): Promise<Result<number, ConcurrencyError>> {
    const rules = this.rules.get(productId) ?? [];
    let changed = 0;
    this.rules.set(
      productId,
      rules.map((fields) => {
        if (!fields.includes(rewrite.from)) return fields;
        changed += 1;
        return fields.map((f) => (f === rewrite.from ? rewrite.to : f));
      }),
    );
    return Promise.resolve(Ok(changed));
  }
}
