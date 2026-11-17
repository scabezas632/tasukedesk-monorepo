/**
 * ADR-0114 §1, §3: how many tickets have a product, in any state and category (a moved ticket keeps its product, ADR-0095): a product some ticket has is not deleted.
 * Counted up to `limit`. The ticketing context implements it (`TicketProductUsageReader`, bound through its `TicketStoreModule`): products never reads tickets.
 * Ids are canonical text; a value that is not an id counts nothing.
 */
export interface ProductTicketUsageReader {
  countOfProduct(productId: string, limit: number): Promise<number>;
}
