import type { Option } from '../../../shared/kernel/result.js';

/** A team as a quick reply sees it (ADR-0019, ADR-0080 §2-3, §6): its product, its level and its name, which the picker shows next to each team reply. */
export interface CannedResponseTeam {
  readonly id: string;
  readonly productId: string;
  /** Level 1 is the help desk; the replies of any other team are offered only in note composers (ADR-0080 §3). */
  readonly level: number;
  /** Shown in the picker so that two replies with the same title can be told apart (ADR-0080 §6); never inserted in a text. */
  readonly name: string;
}

/** What canned-responses asks of the products context about teams; products implements it. */
export interface CannedResponseTeamDirectory {
  /** `None` for a team that does not exist and for a value that is not an id. */
  find(teamId: string): Promise<Option<CannedResponseTeam>>;
}
