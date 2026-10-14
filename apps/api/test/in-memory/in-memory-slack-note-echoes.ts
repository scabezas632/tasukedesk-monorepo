import type { SlackNoteEchoes } from '../../src/slack/application/ports/slack-threads.js';

/**
 * The in-memory twin of `MongoSlackNoteEchoes`: one organization. It never forgets a mark: the day of retention is the Mongo store's TTL index, checked by
 * its own spec only, and no use case depends on a mark being forgotten.
 */
export class InMemorySlackNoteEchoes implements SlackNoteEchoes {
  /** `messageId|channelId` → when it was remembered. */
  readonly marks = new Map<string, Date>();

  remember(messageId: string, channelId: string, now: Date): Promise<void> {
    this.marks.set(`${messageId}|${channelId}`, now);
    return Promise.resolve();
  }

  cameFrom(messageId: string, channelId: string): Promise<boolean> {
    return Promise.resolve(this.marks.has(`${messageId}|${channelId}`));
  }
}
