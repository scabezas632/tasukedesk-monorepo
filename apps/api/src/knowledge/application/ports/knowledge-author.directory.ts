/** Somebody who writes in a product. Never their e-mail. */
export interface KnowledgeAuthor {
  readonly agentId: string;
  readonly displayName: string;
}

/** Implemented by the identity context. */
export interface KnowledgeAuthorDirectory {
  /**
   * Who may be in charge of an article of the product now (ADR-0170 §3), by name: the active agents with a role in Dojo there, or who administer the product (§9). Whoever is deactivated or
   * loses the role is not among them.
   */
  authorsOf(productId: string): Promise<readonly KnowledgeAuthor[]>;
}
