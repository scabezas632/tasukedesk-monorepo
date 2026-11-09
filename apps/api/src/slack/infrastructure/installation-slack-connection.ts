import type { AppLogger } from '../../shared/application/app-logger.js';
import { NestAppLogger } from '../../shared/infrastructure/nest-app-logger.js';
import type { SlackConnection } from '../../installation/application/ports/slack-connection.js';
import type { InstallationSlackApp } from './installation-slack-app.js';

/**
 * The installation's `SlackConnection`: connected while it holds the tokens of a Slack app (ADR-0054 §3), the same test the Slack adapters use before posting,
 * and with the signing secret while that app keeps one (ADR-0077 §5). Each answer reads the stored app first (`reload`): a change saved through another replica
 * counts at once, never after this replica's next periodic read, and this replica's snapshot follows it. The app is only loaded in single mode, so in hosted
 * mode it is never connected (ADR-0054 §7).
 *
 * A read that fails never rejects the caller, and fails closed: without the signing secret the Slackbot gate answers its uniform 404, and the connection is the
 * one this replica last loaded (none if it never loaded one). The failure is logged by the kind of its error, never its message (it may name the database).
 */
export class InstallationSlackConnection implements SlackConnection {
  constructor(
    private readonly app: Pick<InstallationSlackApp, 'tokens' | 'hasSigningSecret' | 'reload'>,
    private readonly logger: AppLogger = new NestAppLogger('SlackConnection'),
  ) {}

  async isConnected(): Promise<boolean> {
    await this.reloaded('is_connected');
    return this.app.tokens() !== undefined;
  }

  async hasSigningSecret(): Promise<boolean> {
    return (await this.reloaded('has_signing_secret')) && this.app.hasSigningSecret();
  }

  /** Whether the stored app was read for this answer; a failure is logged and leaves this replica's snapshot as it was. */
  private async reloaded(answer: 'is_connected' | 'has_signing_secret'): Promise<boolean> {
    try {
      await this.app.reload();
      return true;
    } catch (error) {
      this.logger.warn('slack_connection_reload_failed', { answer, error: error instanceof Error ? error.name : 'unknown' });
      return false;
    }
  }
}
