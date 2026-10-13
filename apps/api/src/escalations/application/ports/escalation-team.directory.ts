import type { Option } from '../../../shared/kernel/result.js';

/** A team as an escalation sees it (ADR-0019, ADR-0025): its product, its level and its members. Never its name. */
export interface EscalationTeam {
  readonly id: string;
  readonly productId: string;
  readonly level: number;
  /** Agents leave every team when they are deactivated or lose their role in the product, so the members are the active ones. */
  readonly memberIds: readonly string[];
}

/** What the escalations context asks of the products context about teams; products implements it. */
export interface EscalationTeamDirectory {
  /** `None` for a team that does not exist and for a value that is not an id. */
  find(teamId: string): Promise<Option<EscalationTeam>>;
}
