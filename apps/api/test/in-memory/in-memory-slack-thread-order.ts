import type { SlackThreadOrder } from '../../src/slack/application/ports/slack-threads.js';

/** The in-memory twin of `MongoSlackThreadOrder`: one organization; there is no replica to read from, so every read sees every acknowledgement. */
export class InMemorySlackThreadOrder implements SlackThreadOrder {
  private readonly cursors = new Map<string, { settled: number; readonly ahead: Set<number> }>();

  acknowledge(ticketId: string, number: number): Promise<void> {
    this.cursorOf(ticketId).ahead.add(number);
    return Promise.resolve();
  }

  settledThrough(ticketId: string): Promise<number> {
    const cursor = this.cursorOf(ticketId);
    while (cursor.ahead.has(cursor.settled + 1)) cursor.settled += 1;
    return Promise.resolve(cursor.settled);
  }

  giveUpThrough(ticketId: string, number: number): Promise<void> {
    const cursor = this.cursorOf(ticketId);
    cursor.settled = Math.max(cursor.settled, number);
    return Promise.resolve();
  }

  private cursorOf(ticketId: string): { settled: number; readonly ahead: Set<number> } {
    let cursor = this.cursors.get(ticketId);
    if (cursor === undefined) {
      cursor = { settled: 0, ahead: new Set() };
      this.cursors.set(ticketId, cursor);
    }
    return cursor;
  }
}
