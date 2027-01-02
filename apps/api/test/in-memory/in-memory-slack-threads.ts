import { CLAIM_STALE_MS } from '../../src/slack/application/ports/slack-threads.js';
import type { OpenSlackThread, SlackThreads, ThreadClaim } from '../../src/slack/application/ports/slack-threads.js';

interface Row {
  ts: string | null;
  claimant: string | null;
  claimedAt: number;
  uncertainAt: Date | null;
  openedAt: number;
  /** ADR-0138 §4: `DUE` while the thread owes its description, `TAKEN` while a run is posting it. */
  description: 'DUE' | 'TAKEN' | null;
}

/** The in-memory twin of `MongoSlackThreads`, for use case tests: one organization, one thread per ticket and channel. */
export class InMemorySlackThreads implements SlackThreads {
  private readonly rows = new Map<string, Row>();
  private readonly closed = new Map<string, Date>();

  find(ticketId: string, channelId: string): Promise<string | undefined> {
    return Promise.resolve(this.closed.has(ticketId) ? undefined : (this.rows.get(`${ticketId}|${channelId}`)?.ts ?? undefined));
  }

  threadsOf(ticketId: string): Promise<readonly OpenSlackThread[]> {
    const open: OpenSlackThread[] = [];
    for (const [key, row] of this.rows) {
      const [ticket, channelId] = key.split('|');
      if (ticket === ticketId && !this.closed.has(ticketId) && channelId !== undefined && row.ts) open.push({ channelId, ts: row.ts });
    }
    return Promise.resolve(open);
  }

  ticketAt(channelId: string, ts: string): Promise<string | undefined> {
    for (const [key, row] of this.rows) {
      const [ticketId, channel] = key.split('|');
      if (channel === channelId && row.ts === ts && !this.closed.has(ticketId ?? '')) return Promise.resolve(ticketId);
    }
    return Promise.resolve(undefined);
  }

  claim(ticketId: string, channelId: string, claimant: string, now: Date): Promise<ThreadClaim> {
    if (this.closed.has(ticketId)) return Promise.resolve({ kind: 'REMOVED' });
    const key = `${ticketId}|${channelId}`;
    const row = this.rows.get(key);
    if (row?.ts) return Promise.resolve({ kind: 'READY', ts: row.ts });
    if (row === undefined || row.claimant === claimant || row.claimedAt + CLAIM_STALE_MS <= now.getTime()) {
      const uncertainAt = row?.uncertainAt ?? null;
      this.rows.set(key, { ts: null, claimant, claimedAt: now.getTime(), uncertainAt, openedAt: 0, description: null });
      return Promise.resolve(uncertainAt === null ? { kind: 'CLAIMED' } : { kind: 'CLAIMED', uncertainSince: uncertainAt });
    }
    return Promise.resolve({ kind: 'BUSY' });
  }

  complete(ticketId: string, channelId: string, claimant: string, ts: string, now: Date, options: { readonly descriptionDue?: boolean } = {}): Promise<boolean> {
    const row = this.rows.get(`${ticketId}|${channelId}`);
    if (this.closed.has(ticketId) || row === undefined || row.claimant !== claimant || row.ts !== null) return Promise.resolve(false);
    Object.assign(row, { ts, claimant: null, uncertainAt: null, openedAt: now.getTime(), description: options.descriptionDue === true ? 'DUE' : null });
    return Promise.resolve(true);
  }

  takeDescription(ticketId: string, channelId: string): Promise<boolean> {
    const row = this.rows.get(`${ticketId}|${channelId}`);
    if (row === undefined || row.description !== 'DUE') return Promise.resolve(false);
    row.description = 'TAKEN';
    return Promise.resolve(true);
  }

  close(ticketId: string, now: Date): Promise<void> {
    this.closed.set(ticketId, now);
    for (const [key, row] of this.rows) if (key.startsWith(`${ticketId}|`)) row.description = null;
    return Promise.resolve();
  }

  removed(): Promise<void> {
    return Promise.resolve();
  }

  restoreDescription(ticketId: string, channelId: string): Promise<void> {
    const row = this.rows.get(`${ticketId}|${channelId}`);
    if (row?.description === 'TAKEN') row.description = 'DUE';
    return Promise.resolve();
  }

  uncertain(ticketId: string, channelId: string, _claimant: string, now: Date): Promise<void> {
    const row = this.rows.get(`${ticketId}|${channelId}`);
    if (row !== undefined && row.ts === null && (row.uncertainAt === null || row.uncertainAt > now)) row.uncertainAt = now;
    return Promise.resolve();
  }

  abandon(ticketId: string, channelId: string, claimant: string): Promise<void> {
    const key = `${ticketId}|${channelId}`;
    const row = this.rows.get(key);
    if (row !== undefined && row.ts === null && row.claimant === claimant) this.rows.delete(key);
    return Promise.resolve();
  }
}
