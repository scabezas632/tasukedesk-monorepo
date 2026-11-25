import type { CustomFieldCatalogField, CustomFieldForm } from '../../domain/ticket-custom-fields.js';

/** What the form of a ticket is asked for: the product's catalog, the ticket's topic and the values its conditions read, by field key (ADR-0118 §4-§5). */
export interface CustomFieldFormQuery {
  readonly productId: string;
  /** The ticket's topic; `null` resolves every field to its `defaultRule`. */
  readonly topicId: string | null;
  /** The values after the request (`customFieldValuesAfter`): the conditions read them, and each one is checked against its field. */
  readonly values: Readonly<Record<string, unknown>>;
  /**
   * ADR-0118 §7: where HOST fields take their values. For a customer, the options the verified token of THAT request signed, by key: a HOST field it brings none for
   * is not in the form (not shown, not required), and a value must be one of them, with the token's label. `'LABELLED'` for a product's backend (an API key) and an
   * agent, who give any `{ value, label }`. Data, never authorization (golden rule 9).
   */
  readonly hostOptions: HostFieldOptions;
  /**
   * ADR-0118 §8, at opening only: the CONTEXT values the request carried, by channel: `page` unsigned (the widget's `context`; a product backend's), `token` signed in
   * the customer's token. Each active CONTEXT field keeps the value of the channel of its trust when it fits its type; everything else is dropped, never refused.
   */
  readonly context?: { readonly page: Readonly<Record<string, unknown>>; readonly token: Readonly<Record<string, unknown>> };
}

/** One option a product signed for a HOST field. */
export interface HostFieldOption {
  readonly value: string;
  readonly label: string;
}

export type HostFieldOptions = Readonly<Record<string, readonly HostFieldOption[]>> | 'LABELLED';

/**
 * ADR-0118 §3-§5: the custom field form of a ticket, answered by the products context from its catalog and topic tree with the same resolver the widget runs: every
 * field of the product's catalog in form order with its rule for the topic and values (`null` for one no form shows), whether the customer sees it, and the check of
 * each value given. Ticketing decides from it what a ticket keeps (`applyCustomFieldChanges`) and never imports the products domain. A product without a catalog,
 * an unknown one and a value that is not an id answer an empty form.
 */
export interface CustomFieldFormDirectory {
  formOf(query: CustomFieldFormQuery): Promise<CustomFieldForm>;
  /**
   * ADR-0118 §11: every field of the product's catalog, archived ones included, with its key, type, fill, trust and source: what a move or a split to another
   * product compares a value with (`inheritedCustomFieldValues`). Empty for a product without a catalog, an unknown one and a value that is not an id.
   */
  catalogOf(productId: string): Promise<readonly CustomFieldCatalogField[]>;
  /**
   * ADR-0120 §8: every field of the organization's catalog, archived ones included, with the organization's label and options: what a filter of the inbox by an
   * organization field is checked against when no product is asked. A product's part (visibility, integrations) is absent: it differs per product. Empty for an
   * organization without a catalog.
   */
  organizationCatalogOf(): Promise<readonly CustomFieldCatalogField[]>;
}
