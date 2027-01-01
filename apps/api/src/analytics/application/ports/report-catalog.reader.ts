import type { Option } from '../../../shared/kernel/result.js';
import type { ReportDimension } from '../../domain/report-card.js';
import type { ReportedProducts } from '../reported-products.js';

/** The dimensions whose values are ids of something with a name. The closed sets (a priority, a channel, a category) are named by whoever shows them. */
export type ReportNamedDimension = Extract<ReportDimension, 'STATUS' | 'TOPIC' | 'TAG' | 'ASSIGNEE' | 'COMPANY' | 'PRODUCT_GROUP' | 'ALIAS' | 'TEAM' | 'PRODUCT' | 'OWN_PRODUCT'>;

/** A custom field that can group a report (ADR-0192 §3): of a list or a checkbox, never a free text. */
export interface ReportFieldDefinition {
  readonly name: string;
  readonly type: 'SELECT' | 'MULTI_SELECT' | 'CHECKBOX';
  /** The name of each option of its list; null for a list that only the product knows (ADR-0118 §7: the options it signs are in no catalog). */
  readonly options: ReadonlyMap<string, string> | null;
}

/** The names of what a report groups and filters by, answered by the contexts that own them. Never an e-mail nor anything of a customer. */
export interface ReportCatalogReader {
  /**
   * The name of each one that exists, archived ones included. A status, a topic and a tag are looked for in the product; one of another product is left out, as an
   * `OWN_PRODUCT` that is not in the list. Over several products, a team carries the name of its product: two of them may have one called the same.
   * So does an alias with its group, always.
   */
  namesOf(products: ReportedProducts, by: ReportNamedDimension, ids: readonly string[]): Promise<ReadonlyMap<string, string>>;
  /** `None` for a field the product does not have (over several products, one that is not of the organization), or one that cannot group. */
  fieldOf(products: ReportedProducts, fieldId: string): Promise<Option<ReportFieldDefinition>>;
}
