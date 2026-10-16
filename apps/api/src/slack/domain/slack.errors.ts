import { DomainError } from '../../shared/kernel/domain-error.js';

/** Which of the two tokens of the Slack app (ADR-0054 §1): the bot's (`xoxb-`, Web API) or the app-level one (`xapp-`, Socket Mode). */
export type SlackTokenField = 'botToken' | 'appToken';

/** A token is not one Slack issues for its role (a bot token that is not `xoxb-`, an app-level token that is not `xapp-`). Names the field, never the value. */
export class InvalidSlackTokensError extends DomainError {
  readonly code = 'INVALID_SLACK_TOKENS';
  constructor(readonly field: SlackTokenField) {
    super(`Invalid Slack token: ${field}`, { problemField: { field } });
  }
}

/** Slack refused the token (revoked, of another kind, an app without Socket Mode): nothing was stored. Names the field, never the value nor Slack's answer. */
export class SlackTokensRejectedError extends DomainError {
  readonly code = 'SLACK_TOKENS_REJECTED';
  constructor(readonly field: SlackTokenField) {
    super(`Slack rejected the token: ${field}`, { problemField: { field } });
  }
}

/** Slack could not be reached or answered with a fault: nothing was decided, and a new try may succeed. */
export class SlackUnavailableError extends DomainError {
  readonly code = 'SLACK_UNAVAILABLE';
  constructor() {
    super('Slack could not be reached');
  }
}

/** The installation has no Slack app connected (ADR-0037: Slack is optional), so there are no channels to choose from. */
export class SlackNotConnectedError extends DomainError {
  readonly code = 'SLACK_NOT_CONNECTED';
  constructor() {
    super('This installation has no Slack app connected');
  }
}

/** The channel is not one the bot is a member of (unknown, archived, or the bot was never invited): it could not post there. Never repeats the id. */
export class SlackChannelNotAvailableError extends DomainError {
  readonly code = 'SLACK_CHANNEL_NOT_AVAILABLE';
  constructor() {
    super('The Slack channel is not one the bot is a member of');
  }
}

/** Who chooses the Slack channel of a product or a team (its PRODUCT_ADMIN) or the triage channel (the organization's administrator). */
export class SlackChannelAdministrationNotAllowedError extends DomainError {
  readonly code = 'SLACK_CHANNEL_ADMINISTRATION_NOT_ALLOWED';
  constructor() {
    super('The actor cannot choose this Slack channel');
  }
}
