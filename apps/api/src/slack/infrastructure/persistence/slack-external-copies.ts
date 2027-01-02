import type { CopyRemoval, ExternalCopySource, FoundCopy, TextsWanted } from '../../../privacy/application/ports/external-copies.js';
import type { ExternalTrace } from '../../../privacy/domain/external-removal.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { SlackDirectMessages } from '../../application/ports/slack-direct-messages.js';
import type { RemoveSlackCopy, SlackCopyTrace } from '../../application/remove-slack-copy.js';
import type { SlackChannelBindingDoc } from './mongo-slack-channel-bindings.js';
import type { SlackThreadDoc } from './mongo-slack-threads.js';

/**
 * What Tasuke Desk posted in Slack about some tickets (ADR-0191 §7): their threads, served by the unique `tenantId + ticketId + channelId` index, and the direct messages. Slack
 * documents a link that opens a channel and none, without asking it, that opens a message: a thread is found in the channel by the number of the ticket, and a direct message has no
 * place at all. A channel that is not linked any more is named by its id.
 */
export class SlackExternalCopies implements ExternalCopySource {
  readonly destination = 'SLACK';

  constructor(
    private readonly threads: TenantScopedCollection<SlackThreadDoc>,
    private readonly bindings: TenantScopedCollection<SlackChannelBindingDoc>,
    private readonly directMessages: Pick<SlackDirectMessages, 'ofTickets'>,
    private readonly removal: Pick<RemoveSlackCopy, 'execute'>,
  ) {}

  async copiesOf(ticketIds: readonly string[]): Promise<readonly FoundCopy[]> {
    const [threads, sent] = await Promise.all([this.threadsOf(ticketIds), this.directMessages.ofTickets(ticketIds)]);
    const direct = [...new Set(sent.map(({ ticketId }) => ticketId))].map((ticketId) => ({ ticketId, place: null, url: null, trace: { kind: 'DIRECT_MESSAGES', ticketId } satisfies SlackCopyTrace }));
    return [...threads.map(({ ts, channelId, ...copy }) => ({ ...copy, trace: { kind: 'THREAD', ticketId: copy.ticketId, channelId, ts } satisfies SlackCopyTrace })), ...direct];
  }

  /** Only the replies that mirror those messages. A direct message never quotes one, and no address of a customer is ever posted, so with no message there is nothing. */
  async copiesOfTexts(texts: readonly TextsWanted[]): Promise<readonly FoundCopy[]> {
    const wanted = new Map(texts.filter(({ messageIds }) => messageIds.length > 0).map(({ ticketId, messageIds }) => [ticketId, messageIds]));
    const threads = await this.threadsOf([...wanted.keys()]);
    return threads.map(({ ts, channelId, ...copy }) => ({ ...copy, trace: { kind: 'TEXTS', ticketId: copy.ticketId, channelId, ts, messageIds: wanted.get(copy.ticketId) ?? [] } satisfies SlackCopyTrace }));
  }

  remove(trace: ExternalTrace, { position }: { readonly position?: ExternalTrace | undefined }): Promise<CopyRemoval> {
    return this.removal.execute(trace, position);
  }

  /** The opened ones that were not removed. */
  private async threadsOf(ticketIds: readonly string[]) {
    if (ticketIds.length === 0) return [];
    const opened = await this.threads.driver.find(
      { ticketId: { $in: ticketIds.map(toBinary) }, ts: { $type: 'string' }, removedAt: null },
      { projection: { ticketId: 1, channelId: 1, ts: 1 } },
    );
    const channels = [...new Set(opened.map(({ channelId }) => channelId))];
    const linked = channels.length === 0 ? [] : await this.bindings.driver.find({ channelId: { $in: channels } }, { projection: { channelId: 1, channelName: 1 } });
    const names = new Map(linked.map(({ channelId, channelName }) => [channelId, `#${channelName}`]));
    return opened.map(({ ticketId, channelId, ts }) => ({
      ticketId: fromBinary(ticketId),
      channelId,
      ts: ts ?? '',
      place: names.get(channelId) ?? channelId,
      url: `https://slack.com/app_redirect?channel=${encodeURIComponent(channelId)}`,
    }));
  }
}
