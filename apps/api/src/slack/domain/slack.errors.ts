import { DomainError } from '../../shared/kernel/domain-error.js';

/**
 * Which secret of the Slack app: the bot token (`xoxb-`, Web API), the app-level token (`xapp-`, Socket Mode, ADR-0054 §1) or the signing secret that
 * verifies Slackbot's MCP requests (ADR-0077 §5).
 */
export type SlackTokenField = 'botToken' | 'appToken' | 'signingSecret';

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

/** ADR-0077 §5: the connected Slack app has no signing secret saved, so Slackbot cannot be verified and is not enabled («Sin él, el MCP no se puede encender»). */
export class SlackSigningSecretMissingError extends DomainError {
  readonly code = 'SLACK_SIGNING_SECRET_MISSING';
  constructor() {
    super('The Slack app of this installation has no signing secret saved');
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
