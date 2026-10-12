/** A product a triage ticket can be classified into: one that takes tickets (active, with its help desk). Its name and prefix are what the agent picks it by. */
export interface TriageProduct {
  readonly productId: string;
  readonly name: string;
  readonly prefix: string;
}

/**
 * What the ticketing context asks of the products context about triage (ADR-0018): the products of the organization a ticket in triage can go to. Who works the
 * queue is a rule of ticketing (`TicketAccessPolicy.canWorkTriage`, ADR-0051) and needs nothing of products. The products context implements it.
 */
export interface TriageDirectory {
  /** The products of the organization that take tickets, in no particular order (the caller sorts them for people). */
  productsForTriage(): Promise<readonly TriageProduct[]>;
}
