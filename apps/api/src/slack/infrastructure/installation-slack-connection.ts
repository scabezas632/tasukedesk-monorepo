import type { SlackConnection } from '../../installation/application/ports/slack-connection.js';
import type { InstallationSlackApp } from './installation-slack-app.js';

/**
 * The installation's `SlackConnection`: connected while it holds the tokens of a Slack app (ADR-0054 §3), the same test the Slack adapters use before posting,
 * and with the signing secret while that app keeps one (ADR-0077 §5). Each answer reads the stored app first (`reload`): a change saved through another replica
 * counts at once, never after this replica's next periodic read, and this replica's snapshot follows it. The app is only loaded in single mode, so in hosted
 * mode it is never connected (ADR-0054 §7).
 */
export class InstallationSlackConnection implements SlackConnection {
  constructor(private readonly app: Pick<InstallationSlackApp, 'tokens' | 'hasSigningSecret' | 'reload'>) {}

  async isConnected(): Promise<boolean> {
    await this.app.reload();
    return this.app.tokens() !== undefined;
  }

  async hasSigningSecret(): Promise<boolean> {
    await this.app.reload();
    return this.app.hasSigningSecret();
  }
}
