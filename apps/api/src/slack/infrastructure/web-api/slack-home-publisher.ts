import type { SlackTokens } from '../../application/ports/slack-app.js';
import type { SlackHomePublication, SlackHomePublisher, SlackHomePublishOutcome } from '../../application/ports/slack-home.js';
import { slackCallFailureOf } from './slack-web-clients.js';
import type { SlackWebClients } from './slack-web-clients.js';

/**
 * `SlackHomePublisher` over the Web API with the bot token: `views.publish` for one `user_id`, with the hash of the view it was read against when there is
 * one. The installation is of one organization (ADR-0054), so the tenant names no other token. Nothing of the view is logged here or anywhere.
 */
export class WebApiSlackHomePublisher implements SlackHomePublisher {
  constructor(
    private readonly clients: SlackWebClients,
    private readonly app: { tokens(): SlackTokens | undefined },
  ) {}

  async publish(publication: SlackHomePublication): Promise<SlackHomePublishOutcome> {
    const token = this.app.tokens()?.botToken;
    if (token === undefined) return { kind: 'FAILED', failure: 'NOT_CONNECTED' };
    try {
      await this.clients.for(token).views.publish({
        user_id: publication.slackUserId,
        // The SDK's view type is a closed union of block shapes; the builder's blocks are Block Kit as Slack documents it.
        view: publication.view as never,
        ...(publication.hash === undefined ? {} : { hash: publication.hash }),
      });
      return { kind: 'PUBLISHED' };
    } catch (error) {
      const failure = slackCallFailureOf(error);
      switch (failure.kind) {
        case 'RATE_LIMITED':
          return { kind: 'RATE_LIMITED', retryAfterSeconds: failure.retryAfterSeconds };
        case 'AUTH':
          return { kind: 'FAILED', failure: 'AUTH' };
        case 'PLATFORM':
          return failure.error === 'hash_conflict' ? { kind: 'HASH_CONFLICT' } : { kind: 'FAILED', failure: 'PLATFORM', code: failure.error };
        case 'UNAVAILABLE':
          return { kind: 'FAILED', failure: 'UNAVAILABLE' };
      }
    }
  }
}
