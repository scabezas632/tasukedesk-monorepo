import type { Option } from '../../../shared/kernel/result.js';

/** What canned-responses asks of the products context about a product (ADR-0080 §4): its name, the `{{product.name}}` field. Products implements it. */
export interface CannedResponseProductDirectory {
  /** `None` for a product that does not exist and for a value that is not an id. */
  nameOf(productId: string): Promise<Option<string>>;
}
