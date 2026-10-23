import type { Option } from '../../../shared/kernel/result.js';

/** An agent of the organization that an address of the source help desk matched (ADR-0078 §4): who, and whether they still work here. */
export interface ImportedAgentMatch {
  readonly agentId: string;
  readonly active: boolean;
}

/**
 * Asked of the identity context by the import only (ADR-0078 §4): the agent of the organization with this address, active or deactivated, compared without
 * letter case; `None` when nobody has it. The address never leaves this question (golden rule 7).
 */
export interface ImportAgentDirectory {
  findByEmail(email: string): Promise<Option<ImportedAgentMatch>>;
}
