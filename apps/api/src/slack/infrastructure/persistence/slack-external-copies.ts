import type { ExternalCopySource, FoundCopy, TextsWanted } from '../../../privacy/application/ports/external-copies.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { SlackChannelBindingDoc } from './mongo-slack-channel-bindings.js';
import type { SlackThreadDoc } from './mongo-slack-threads.js';

/**
 * The threads of Slack about some tickets (ADR-0191 §7). Served by the unique `tenantId + ticketId + channelId` index. Slack documents a link that opens a channel and none, without
 * asking it, that opens a message: the thread is found in the channel by the number of the ticket. A channel that is not linked any more is named by its id.
 */
export class SlackExternalCopies implements ExternalCopySource {
  readonly destination = 'SLACK';

  constructor(
    private readonly threads: TenantScopedCollection<SlackThreadDoc>,
    private readonly bindings: TenantScopedCollection<SlackChannelBindingDoc>,
  ) {}

  async copiesOf(ticketIds: readonly string[]): Promise<readonly FoundCopy[]> {
    const opened = await this.threads.driver.find({ ticketId: { $in: ticketIds.map(toBinary) }, ts: { $type: 'string' } }, { projection: { ticketId: 1, channelId: 1 } });
    const channels = [...new Set(opened.map(({ channelId }) => channelId))];
    const linked = channels.length === 0 ? [] : await this.bindings.driver.find({ channelId: { $in: channels } }, { projection: { channelId: 1, channelName: 1 } });
    const names = new Map(linked.map(({ channelId, channelName }) => [channelId, `#${channelName}`]));
    return opened.map(({ ticketId, channelId }) => ({ ticketId: fromBinary(ticketId), place: names.get(channelId) ?? channelId, url: `https://slack.com/app_redirect?channel=${encodeURIComponent(channelId)}`, trace: null }));
  }

  copiesOfTexts(texts: readonly TextsWanted[]): Promise<readonly FoundCopy[]> {
    return this.copiesOf(texts.map(({ ticketId }) => ticketId));
  }

  /** What it takes to find it again is not written down yet, so each copy is for a person and nobody asks for this. */
  remove(): Promise<never> {
    return Promise.reject(new Error('Nothing removes the copies of Slack yet'));
  }
}
