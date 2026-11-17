/**
 * ADR-0114 §3: how many escalations relate a product: one of its tickets is escalated, or one of its teams is (or was) a leg of an escalation of another product's
 * ticket. Any state; counted up to `limit`. The escalations context implements it (`EscalationProductUsageReader`, bound through its `EscalationStoreModule`).
 * Ids are canonical text.
 */
export interface ProductEscalationUsageReader {
  countRelating(productId: string, teamIds: readonly string[], limit: number): Promise<number>;
}
