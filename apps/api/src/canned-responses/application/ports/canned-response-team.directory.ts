import type { Option } from '../../../shared/kernel/result.js';

/** A team as a quick reply sees it (ADR-0019, ADR-0078 §2-3): its product and its level. Never its name. */
export interface CannedResponseTeam {
  readonly id: string;
  readonly productId: string;
  /** Level 1 is the help desk; the replies of any other team are offered only in note composers (ADR-0078 §3). */
  readonly level: number;
}

/** What canned-responses asks of the products context about teams; products implements it. */
export interface CannedResponseTeamDirectory {
  /** `None` for a team that does not exist and for a value that is not an id. */
  find(teamId: string): Promise<Option<CannedResponseTeam>>;
}
