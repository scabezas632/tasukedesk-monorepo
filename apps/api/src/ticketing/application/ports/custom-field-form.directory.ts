import type { CustomFieldForm } from '../../domain/ticket-custom-fields.js';

/** What the form of a ticket is asked for: the product's catalog, the ticket's topic and the values its conditions read, by field key (ADR-0118 §4-§5). */
export interface CustomFieldFormQuery {
  readonly productId: string;
  /** The ticket's topic; `null` resolves every field to its `defaultRule`. */
  readonly topicId: string | null;
  /** The values after the request (`customFieldValuesAfter`): the conditions read them, and each one is checked against its field. */
  readonly values: Readonly<Record<string, unknown>>;
}

/**
 * ADR-0118 §3-§5: the custom field form of a ticket, answered by the products context from its catalog and topic tree with the same resolver the widget runs: every
 * field of the product's catalog in form order with its rule for the topic and values (`null` for one no form shows), whether the customer sees it, and the check of
 * each value given. Ticketing decides from it what a ticket keeps (`applyCustomFieldChanges`) and never imports the products domain. A product without a catalog,
 * an unknown one and a value that is not an id answer an empty form.
 */
export interface CustomFieldFormDirectory {
  formOf(query: CustomFieldFormQuery): Promise<CustomFieldForm>;
}
