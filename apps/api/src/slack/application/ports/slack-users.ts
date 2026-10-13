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
