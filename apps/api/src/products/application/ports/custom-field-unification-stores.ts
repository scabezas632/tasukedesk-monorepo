import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';

/** One field id rewritten into another (ADR-0120 §5 «Unificar»): the field of the product (`from`) becomes the organization field (`to`, whose key is `key`). */
export interface CustomFieldIdRewrite {
  readonly from: string;
  readonly to: string;
  readonly key: string;
}

/** The option types whose stored values a unification compares with the organization field's options. */
export type CustomFieldOptionType = 'SELECT' | 'MULTI_SELECT';

/**
 * ADR-0120 §5 «Unificar», implemented by the ticketing context over its own collection: what a unification asks of the tickets of the tenant of the work in
 * progress. Every method works on the store's side: no value of a ticket (option, number, text) ever reaches the caller, a log line or a span (golden rule 7,
 * ADR-0120 §9); only ids and counts come back.
 */
export interface CustomFieldUnificationTickets {
  /** How many tickets hold a value of the field: what the organization admin is shown before unifying (how many, never which, ADR-0017). */
  countHolding(fieldId: string): Promise<number>;
  /** Whether some ticket holds, for the field, an option value outside `values` (a SELECT's value, or one item of a MULTI_SELECT's list). */
  holdsValueOutside(fieldId: string, type: CustomFieldOptionType, values: readonly string[]): Promise<boolean>;
  /**
   * Rewrites up to `limit` tickets that hold `from` so their value (its entry and, for a TEXT, its text under `pii`) names `to` and its key, keeping the value
   * and its label snapshot. A ticket that already holds `to` keeps that value and loses the one of `from` (never two values of one field; none holds `from`
   * afterwards). Joins the unit of work it is called in, so a batch commits whole or not at all; idempotent (a rewritten ticket no longer matches).
   * Answers how many tickets it rewrote: 0 when none holds `from`.
   */
  rewriteBatch(rewrite: CustomFieldIdRewrite, limit: number): Promise<number>;
  /**
   * From now on, a ticket saved with a value of `from` (an agent's or a handler's save of a ticket loaded before a batch rewrote it) is stored with `to` and its key,
   * keeping the value and its label: the edit is kept, and no value is left behind once the unification completes. Called at the switch, in its unit of work;
   * idempotent.
   */
  recordMerge(rewrite: CustomFieldIdRewrite): Promise<void>;
  /** How many tickets OF THE PRODUCT hold a value of the field: a failed unification undoes its rewrite until none does. */
  countHoldingIn(productId: string, fieldId: string): Promise<number>;
  /**
   * `rewriteBatch` limited to the tickets of one product: a failed unification (ADR-0120 §5) gives the tickets it rewrote back to the product's field, without
   * touching the organization field's values in the other products. Same guarantees: values never read, one unit of work, idempotent, answers how many.
   */
  rewriteProductBatch(productId: string, rewrite: CustomFieldIdRewrite, limit: number): Promise<number>;
}

/**
 * ADR-0120 §5 «Unificar», implemented by the automations context over its own rules: the `CUSTOM_FIELD` conditions of the rules of one product that name `from`
 * name `to` instead (operator and value kept), each changed rule recording its update with `ctx`. Joins the unit of work it is called in; idempotent. Answers how
 * many rules changed, or `Err(ConcurrencyError)` when an admin changed one meanwhile (the caller's unit of work rolls back and runs again).
 */
export interface CustomFieldUnificationAutomations {
  rewriteConditions(productId: string, rewrite: CustomFieldIdRewrite, ctx: DomainContext): Promise<Result<number, ConcurrencyError>>;
}
