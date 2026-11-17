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
  listWithRole(productId: string): Promise<readonly ProductMember[]>;
}
