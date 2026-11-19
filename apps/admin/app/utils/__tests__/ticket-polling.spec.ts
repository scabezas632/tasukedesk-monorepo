import { describe, expect, it } from 'vitest';
import { TICKET_POLL_INTERVAL_MS, TICKET_REFRESH_INTERVAL_MS, ticketPollStep } from '../ticket-polling';

const at = (lastReadAt: number, now: number, following = false, awaitingDelivery = false) => ticketPollStep({ following, awaitingDelivery, lastReadAt, now });

describe('what the open ticket does on each tick of its poll', () => {
  it('ticks often enough to follow a reply on its way, and reads the quiet ticket every 10 s', () => {
    expect(TICKET_POLL_INTERVAL_MS).toBe(2_000);
    expect(TICKET_REFRESH_INTERVAL_MS).toBe(10_000);
  });

  it('follows a common reply first, whatever else is going on', () => {
    expect(at(0, 20_000, true, true)).toBe('follow-common-reply');
    expect(at(0, 1_000, true, false)).toBe('follow-common-reply');
  });

  it('reads the ticket on every tick while a reply of its own is on its way', () => {
    expect(at(0, 2_000, false, true)).toBe('refresh');
  });

  it('reads a quiet ticket again once 10 s went by since the last read, and waits before', () => {
    expect(at(0, 9_999)).toBe('wait');
    expect(at(0, 10_000)).toBe('refresh');
    expect(at(5_000, 30_000)).toBe('refresh'); // a tab shown again after a long while catches up at once
  });
});
