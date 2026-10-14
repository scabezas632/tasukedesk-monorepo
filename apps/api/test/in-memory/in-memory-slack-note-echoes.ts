import type { SlackNoteEchoes } from '../../src/slack/application/ports/slack-threads.js';

/** The in-memory twin of `MongoSlackNoteEchoes`: one organization. */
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
