import type { Option, Result } from '../../../shared/kernel/result.js';
import type { SlackNotConnectedError, SlackUnavailableError } from '../../domain/slack.errors.js';
import type { SlackChannelBinding, SlackChannelKey } from '../../domain/slack-channel-binding.js';

/** A Slack channel the bot is a member of, as the pickers of the panel show it. `external`: shared with another organization (Slack Connect, `is_ext_shared`). */
export interface SlackChannel {
  readonly id: string;
  readonly name: string;
  readonly isPrivate: boolean;
  readonly external: boolean;
}

/** Application port: the channels of the connected workspace the bot was invited to (public and private), read with the bot token. */
export interface SlackChannelDirectory {
  memberChannels(): Promise<Result<readonly SlackChannel[], SlackNotConnectedError | SlackUnavailableError>>;
  /** That channel, when it exists, is not archived and the bot is a member of it. */
  memberChannel(id: string): Promise<Result<Option<SlackChannel>, SlackNotConnectedError | SlackUnavailableError>>;
}

/** Application port: the channel chosen for each product, team and the triage queue of the organization (one per key). */
export interface SlackChannelBindings {
  find(key: SlackChannelKey): Promise<SlackChannelBinding | undefined>;
  /** The teams whose channel this is (ADR-0056 §3: a thread there is an escalation's); none for a product or triage channel, or one nobody chose. */
  teamsAt(channelId: string): Promise<readonly string[]>;
  put(binding: SlackChannelBinding): Promise<void>;
  remove(key: SlackChannelKey): Promise<void>;
}

/** Application port, asked of the products context: whether a product is the organization's, and the product a team belongs to (`undefined` for a team it does not have). */
export interface SlackTargetDirectory {
  productExists(productId: string): Promise<boolean>;
  productOf(teamId: string): Promise<string | undefined>;
}
