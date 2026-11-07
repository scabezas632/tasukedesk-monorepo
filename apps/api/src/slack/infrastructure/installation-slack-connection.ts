import type { SlackConnection } from '../../installation/application/ports/slack-connection.js';
import type { InstallationSlackApp } from './installation-slack-app.js';

/**
 * The installation's `SlackConnection`: connected while it holds the tokens of a Slack app (ADR-0054 §3), the same test the Slack adapters use before posting.
 * The app is only loaded in single mode, so in hosted mode it is never connected (ADR-0054 §7).
 */
export class InstallationSlackConnection implements SlackConnection {
  constructor(private readonly app: Pick<InstallationSlackApp, 'tokens' | 'slackbot'>) {}

  isConnected(): Promise<boolean> {
    return Promise.resolve(this.app.tokens() !== undefined);
  }

  hasSigningSecret(): Promise<boolean> {
    return Promise.resolve(this.app.slackbot() !== undefined);
  }
}
