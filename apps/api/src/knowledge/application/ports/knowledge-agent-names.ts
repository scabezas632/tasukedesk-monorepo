/** Implemented by the identity context: who wrote or published an article. */
export interface KnowledgeAgentNames {
  /** The display name of each agent, a deactivated one included; an agent the organization does not have is left out. Never the e-mail. */
  displayNamesOf(agentIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
