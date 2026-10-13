import { CLAIM_STALE_MS } from '../../src/slack/application/post-slack-thread-update.js';
import type { SlackThreads, ThreadClaim } from '../../src/slack/application/ports/slack-threads.js';

interface Row {
  ts: string | null;
  claimant: string | null;
  claimedAt: number;
  openedAt: number;
}

/** The in-memory twin of `MongoSlackThreads`, for use case tests: one organization, one thread per ticket and channel. */
export class InMemorySlackThreads implements SlackThreads {
  private readonly rows = new Map<string, Row>();

  find(ticketId: string, channelId: string): Promise<string | undefined> {
    return Promise.resolve(this.rows.get(`${ticketId}|${channelId}`)?.ts ?? undefined);
  }

  latestElsewhere(ticketId: string, channelId: string): Promise<{ channelId: string; ts: string } | undefined> {
    const found = [...this.rows.entries()]
      .filter(([key, row]) => key.startsWith(`${ticketId}|`) && !key.endsWith(`|${channelId}`) && row.ts !== null)
      .sort((a, b) => b[1].openedAt - a[1].openedAt)[0];
    return Promise.resolve(found === undefined ? undefined : { channelId: found[0].split('|')[1] ?? '', ts: found[1].ts ?? '' });
  }

  claim(ticketId: string, channelId: string, claimant: string, now: Date): Promise<ThreadClaim> {
    const key = `${ticketId}|${channelId}`;
    const row = this.rows.get(key);
    if (row?.ts) return Promise.resolve({ kind: 'READY', ts: row.ts });
    if (row === undefined || row.claimant === claimant || row.claimedAt + CLAIM_STALE_MS <= now.getTime()) {
      this.rows.set(key, { ts: null, claimant, claimedAt: now.getTime(), openedAt: 0 });
      return Promise.resolve({ kind: 'CLAIMED' });
    }
    return Promise.resolve({ kind: 'BUSY' });
  }

  complete(ticketId: string, channelId: string, claimant: string, ts: string, now: Date): Promise<void> {
    const row = this.rows.get(`${ticketId}|${channelId}`);
    if (row !== undefined && row.claimant === claimant && row.ts === null) Object.assign(row, { ts, claimant: null, openedAt: now.getTime() });
    return Promise.resolve();
  }

  abandon(ticketId: string, channelId: string, claimant: string): Promise<void> {
    const key = `${ticketId}|${channelId}`;
    const row = this.rows.get(key);
    if (row !== undefined && row.ts === null && row.claimant === claimant) this.rows.delete(key);
    return Promise.resolve();
  }
}
