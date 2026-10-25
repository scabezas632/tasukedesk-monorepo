import type { Option } from '../../../shared/kernel/result.js';

/** Asked of the canned-responses context (ADR-0080, ADR-0085 §3): the ACTIVE replies of the PRODUCT scope of a product, the only ones a rule may name. */
export interface AutomationQuickReplyDirectory {
  isProductReplyOf(productId: string, quickReplyId: string): Promise<boolean>;
  /** The text (a template of the ADR-0080 §4 fields) of that reply when it is still an active PRODUCT reply of the product; `None` otherwise (archived, gone). */
  productReplyTextOf(productId: string, quickReplyId: string): Promise<Option<string>>;
}
