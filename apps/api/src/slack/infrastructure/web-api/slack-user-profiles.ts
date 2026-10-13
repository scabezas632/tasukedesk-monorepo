import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { SlackNotConnectedError, SlackUnavailableError } from '../../domain/slack.errors.js';
import type { SlackTokens } from '../../application/ports/slack-app.js';
import type { SlackUserProfiles } from '../../application/ports/slack-users.js';
import { slackCallFailureOf } from './slack-web-clients.js';
import type { SlackWebClients } from './slack-web-clients.js';

interface UserJson {
  readonly deleted?: boolean;
  readonly is_bot?: boolean;
  readonly profile?: { readonly email?: string };
}

/**
 * `users.info` with the bot token (`users:read`, `users:read.email`): the e-mail of a person of the workspace. A bot, a deleted user, an unknown one or a
 * profile without an e-mail has none. The e-mail is personal data: it is only compared, never logged or stored.
 */
export class WebApiSlackUserProfiles implements SlackUserProfiles {
  constructor(
    private readonly clients: SlackWebClients,
    private readonly app: { tokens(): SlackTokens | undefined },
  ) {}

  async emailOf(slackUserId: string): Promise<Result<string | undefined, SlackUnavailableError | SlackNotConnectedError>> {
    const token = this.app.tokens()?.botToken;
    if (token === undefined) return Err(new SlackNotConnectedError());
    try {
      const user = (await this.clients.for(token).users.info({ user: slackUserId })).user as UserJson | undefined;
      if (user === undefined || user.deleted === true || user.is_bot === true) return Ok(undefined);
      const email = user.profile?.email;
      return Ok(typeof email === 'string' && email !== '' ? email : undefined);
    } catch (error) {
      const failure = slackCallFailureOf(error);
      if (failure.kind === 'PLATFORM' && failure.error === 'user_not_found') return Ok(undefined);
      return Err(new SlackUnavailableError());
    }
  }
}
