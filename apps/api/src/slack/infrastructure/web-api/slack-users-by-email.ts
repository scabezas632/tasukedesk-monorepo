import type { SlackTokens, SlackWorkspace } from '../../application/ports/slack-app.js';
import type { SlackUserLookup, SlackUsersByEmail } from '../../application/ports/slack-users.js';
import { slackCallFailureOf } from './slack-web-clients.js';
import type { SlackWebClients } from './slack-web-clients.js';

interface UserJson {
  readonly id?: string;
  readonly team_id?: string;
  readonly deleted?: boolean;
  readonly is_bot?: boolean;
}

/**
 * `users.lookupByEmail` with the bot token (`users:read.email`, already granted, ADR-0054 §2): the Slack user of an agent's e-mail (ADR-0140 §3). Only a person of the
 * installation's own workspace is found: a user of another workspace (Slack Connect, whose `team_id` differs from the one `auth.test` gave when the app was connected),
 * one that does not say its workspace, a deleted user and a bot never receive a direct message. The e-mail is personal data: it is sent to Slack and compared, never
 * logged or stored here.
 */
export class WebApiSlackUsersByEmail implements SlackUsersByEmail {
  constructor(
    private readonly clients: SlackWebClients,
    private readonly app: { tokens(): SlackTokens | undefined; current(): { readonly workspace: SlackWorkspace } | undefined },
  ) {}

  async userOfEmail(email: string): Promise<SlackUserLookup> {
    const token = this.app.tokens()?.botToken;
    const ownTeamId = this.app.current()?.workspace.teamId;
    if (token === undefined || ownTeamId === undefined) return { status: 'UNAVAILABLE' };
    try {
      const user = (await this.clients.for(token).users.lookupByEmail({ email })).user as UserJson | undefined;
      if (user?.id === undefined || user.id === '' || user.deleted === true || user.is_bot === true || user.team_id !== ownTeamId) return { status: 'NOT_FOUND' };
      return { status: 'FOUND', userId: user.id };
    } catch (error) {
      const failure = slackCallFailureOf(error);
      if (failure.kind === 'PLATFORM' && failure.error === 'users_not_found') return { status: 'NOT_FOUND' };
      return { status: 'UNAVAILABLE' };
    }
  }
}
