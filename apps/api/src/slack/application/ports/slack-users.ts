import type { Result } from '../../../shared/kernel/result.js';
import type { SlackNotConnectedError, SlackUnavailableError } from '../../domain/slack.errors.js';

/** Application port: the e-mail of a Slack user (`users.info` with `users:read.email`); `undefined` for a bot, a deleted user or one Slack gives no e-mail for. */
export interface SlackUserProfiles {
  emailOf(slackUserId: string): Promise<Result<string | undefined, SlackUnavailableError | SlackNotConnectedError>>;
}

/**
 * Application port, asked of the identity context: the ACTIVE agent of the organization in context with this e-mail (lowercase), `undefined` when there is
 * none or more than one (an e-mail that does not name one agent maps nobody).
 */
export interface ActiveAgentsByEmail {
  activeAgentIdByEmail(email: string): Promise<string | undefined>;
}

/**
 * ADR-0140 §3: what Slack answers to «who has this e-mail» (`users.lookupByEmail`, ADR-0054 §5). `FOUND`: a person of the installation's own workspace, with
 * their user id. `NOT_FOUND`: nobody has it, or the user is deleted, a bot or from another workspace (Slack Connect: never a direct message). `UNAVAILABLE`:
 * Slack could not be asked (not reached, a fault, a refused token, no app connected): nothing was decided, and a new try may answer.
 */
export type SlackUserLookup = { readonly status: 'FOUND'; readonly userId: string } | { readonly status: 'NOT_FOUND' } | { readonly status: 'UNAVAILABLE' };

/** Application port: the Slack user of an e-mail (lowercase, trimmed). The e-mail is personal data: it is only compared, never logged or stored. */
export interface SlackUsersByEmail {
  userOfEmail(email: string): Promise<SlackUserLookup>;
}
