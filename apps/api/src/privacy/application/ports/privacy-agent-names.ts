/** Implemented by the identity context: who attended a request, for the panel only. */
export interface PrivacyAgentNames {
  /** The display name of each agent, a deactivated one included; an agent the organization does not have is left out. Never the e-mail. */
  displayNamesOf(agentIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
