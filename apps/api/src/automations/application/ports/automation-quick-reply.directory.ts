/** Asked of the canned-responses context (ADR-0080, ADR-0085 §3): whether a quick reply is an ACTIVE reply of the PRODUCT scope of that product. */
export interface AutomationQuickReplyDirectory {
  isProductReplyOf(productId: string, quickReplyId: string): Promise<boolean>;
}
