import type { SlackNoteEchoes } from '../../src/slack/application/ports/slack-threads.js';

/** The in-memory twin of `MongoSlackNoteEchoes`: one organization. */
export class InMemorySlackNoteEchoes implements SlackNoteEchoes {
  private readonly marks = new Set<string>();

  remember(messageId: string, channelId: string): Promise<void> {
    this.marks.add(`${messageId}|${channelId}`);
    return Promise.resolve();
  }

  cameFrom(messageId: string, channelId: string): Promise<boolean> {
    return Promise.resolve(this.marks.has(`${messageId}|${channelId}`));
  }
}
