import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { SlackTokensRejectedError, SlackUnavailableError } from '../../domain/slack.errors.js';
import type { SlackTokenField } from '../../domain/slack.errors.js';
import type { SlackTokenVerifier, SlackWorkspace } from '../../application/ports/slack-app.js';
import { slackCallFailureOf } from './slack-web-clients.js';
import type { SlackWebClients } from './slack-web-clients.js';

const refusalOf = (error: unknown, field: SlackTokenField): SlackTokensRejectedError | SlackUnavailableError =>
  slackCallFailureOf(error).kind === 'AUTH' ? new SlackTokensRejectedError(field) : new SlackUnavailableError();

/**
 * ADR-0054 §3 over the Web API: `auth.test` proves the bot token and names its workspace; `apps.connections.open` proves the app-level token (it needs
 * `connections:write`, and an app without Socket Mode cannot open one). The opening's URL is not used: the connection itself is the lease holder's.
 */
export class WebApiSlackTokenVerifier implements SlackTokenVerifier {
  constructor(private readonly clients: SlackWebClients) {}

  async verifyBotToken(botToken: string): Promise<Result<SlackWorkspace, SlackTokensRejectedError | SlackUnavailableError>> {
    try {
      const answer = await this.clients.for(botToken).auth.test();
      if (typeof answer.team_id !== 'string' || typeof answer.user_id !== 'string') return Err(new SlackUnavailableError());
      return Ok({ teamId: answer.team_id, teamName: typeof answer.team === 'string' ? answer.team : '', botUserId: answer.user_id });
    } catch (error) {
      return Err(refusalOf(error, 'botToken'));
    }
  }

  async verifyAppToken(appToken: string): Promise<Result<void, SlackTokensRejectedError | SlackUnavailableError>> {
    try {
      await this.clients.for(appToken).apps.connections.open();
      return Ok(undefined);
    } catch (error) {
      return Err(refusalOf(error, 'appToken'));
    }
  }
}
