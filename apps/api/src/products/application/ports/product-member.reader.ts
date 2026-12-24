/** An agent that holds a role in a product: its id and its display name (an agent's, shown to the tenant admin like the list of agents; never an address). */
export interface ProductMember {
  readonly id: string;
  readonly name: string;
}

/**
 * ADR-0115 §3: the agents that hold a role in a product, who lose it when the product is deleted (they stay agents). The identity context implements it
 * (`AgentProductMembers`, bound through its `AgentStoreModule`). Ids are canonical text.
 */
export interface ProductMemberReader {
  /** The agents with a role in the product in Desk: who can work its tickets. */
  listWithRole(productId: string): Promise<readonly ProductMember[]>;
  /** The people with a role in the product in Desk or in Dojo (ADR-0170 §9): everybody who loses one with it. */
  listWithAnyRole(productId: string): Promise<readonly ProductMember[]>;
}
