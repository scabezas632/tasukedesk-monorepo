import type { SentDirectMessage, SlackDirectMessages } from '../../src/slack/application/ports/slack-direct-messages.js';

/** The in-memory twin of `MongoSlackDirectMessages`, for use case tests: one organization. `failing` makes a record fail. */
export class InMemorySlackDirectMessages implements SlackDirectMessages {
  failing = false;
  private readonly rows = new Map<string, SentDirectMessage & { readonly sentAt: Date }>();

  record(message: SentDirectMessage, sentAt: Date): Promise<void> {
    if (this.failing) return Promise.reject(new Error('down'));
    this.rows.set(`${message.ticketId}|${message.channelId}|${message.ts}`, { ...message, sentAt });
    return Promise.resolve();
  }

  ofTickets(ticketIds: readonly string[]): Promise<readonly SentDirectMessage[]> {
    return Promise.resolve([...this.rows.values()].filter(({ ticketId }) => ticketIds.includes(ticketId)).map(({ ticketId, channelId, ts }) => ({ ticketId, channelId, ts })));
  }

  forget({ ticketId, channelId, ts }: SentDirectMessage): Promise<void> {
    this.rows.delete(`${ticketId}|${channelId}|${ts}`);
    return Promise.resolve();
  }
}
