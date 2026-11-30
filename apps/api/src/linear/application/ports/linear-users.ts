import type { LinearCall } from './linear-issues.js';

/** A user of the workspace as the comment sync reads it (ADR-0124 §3). PERSONAL DATA in `email`: it only reaches the agents' lookup, never a log. */
export interface LinearUserRef {
  readonly id: string;
  readonly email: string;
  /** An installed application rather than a person: never an agent. */
  readonly app: boolean;
}

/** The users of the connected workspace, read with an access token of `LINEAR_ACCESS_TOKENS`, for a comment whose webhook named its author without an e-mail. */
export interface LinearUsers {
  /** The active user with this id; `null` when Linear has none (unknown, suspended or disabled). */
  findUser(accessToken: string, userId: string, now: Date): Promise<LinearCall<LinearUserRef | null>>;
}
