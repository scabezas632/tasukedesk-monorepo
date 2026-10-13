import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { SlackNotConnectedError, SlackUnavailableError } from '../../domain/slack.errors.js';
import type { SlackTokens } from '../../application/ports/slack-app.js';
import type { SlackChannel, SlackChannelDirectory } from '../../application/ports/slack-channels.js';
import { slackCallFailureOf } from './slack-web-clients.js';
import type { SlackWebClients } from './slack-web-clients.js';

/** A page of `conversations.list` is at most 200 channels (Slack's advice); a workspace past 20 pages (4000 channels) is cut, which the picker can live with. */
const PAGE_SIZE = 200;
const MAX_PAGES = 20;

interface ConversationJson {
  readonly id?: string;
  readonly name?: string;
  readonly is_private?: boolean;
  readonly is_ext_shared?: boolean;
  readonly is_archived?: boolean;
  readonly is_member?: boolean;
}

const channelOf = (conversation: ConversationJson): SlackChannel | undefined =>
  typeof conversation.id === 'string' && typeof conversation.name === 'string' && conversation.is_member === true && conversation.is_archived !== true
    ? { id: conversation.id, name: conversation.name, isPrivate: conversation.is_private === true, external: conversation.is_ext_shared === true }
    : undefined;

/**
 * The channels of the connected workspace with the bot token (`channels:read`, `groups:read`): public and private ones, only those the bot was invited to.
 * Any failure of Slack (a token it no longer takes included: the administrator replaces it from the panel) is "unavailable": nothing is decided on it.
 */
export class WebApiSlackChannelDirectory implements SlackChannelDirectory {
  constructor(
    private readonly clients: SlackWebClients,
    private readonly app: { tokens(): SlackTokens | undefined },
  ) {}

  async memberChannels(): Promise<Result<readonly SlackChannel[], SlackNotConnectedError | SlackUnavailableError>> {
    const token = this.app.tokens()?.botToken;
    if (token === undefined) return Err(new SlackNotConnectedError());
    const client = this.clients.for(token);
    const channels: SlackChannel[] = [];
    let cursor: string | undefined;
    try {
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const answer = await client.conversations.list({ types: 'public_channel,private_channel', exclude_archived: true, limit: PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) });
        for (const conversation of (answer.channels ?? []) as ConversationJson[]) {
          const channel = channelOf(conversation);
          if (channel !== undefined) channels.push(channel);
        }
        cursor = answer.response_metadata?.next_cursor;
        if (cursor === undefined || cursor === '') break;
      }
    } catch {
      return Err(new SlackUnavailableError());
    }
    return Ok(channels);
  }

  async memberChannel(id: string): Promise<Result<Option<SlackChannel>, SlackNotConnectedError | SlackUnavailableError>> {
    const token = this.app.tokens()?.botToken;
    if (token === undefined) return Err(new SlackNotConnectedError());
    try {
      const answer = await this.clients.for(token).conversations.info({ channel: id });
      const channel = answer.channel === undefined ? undefined : channelOf(answer.channel);
      return Ok(channel === undefined ? None : Some(channel));
    } catch (error) {
      const failure = slackCallFailureOf(error);
      if (failure.kind === 'PLATFORM' && failure.error === 'channel_not_found') return Ok(None);
      return Err(new SlackUnavailableError());
    }
  }
}
