import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTicketCache } from '../ticket-cache';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('the cache of tickets', () => {
  it('answers a ticket that was prefetched without asking again', async () => {
    const fetchOne = vi.fn((id: string) => Promise.resolve({ id }));
    const cache = createTicketCache(fetchOne, 60_000);
    cache.prefetch('a');
    expect(await cache.get('a')).toEqual({ id: 'a' });
    expect(fetchOne).toHaveBeenCalledTimes(1);
  });

  it('knows what it already has, so a screen can show it at once and check it in the background', async () => {
    const cache = createTicketCache((id: string) => Promise.resolve({ id }), 60_000);
    expect(cache.peek('a')).toBeUndefined();
    await cache.get('a');
    expect(cache.peek('a')).toEqual({ id: 'a' });
  });

  it('asks again after the entry is old', async () => {
    const fetchOne = vi.fn((id: string) => Promise.resolve({ id }));
    const cache = createTicketCache(fetchOne, 60_000);
    await cache.get('a');
    vi.advanceTimersByTime(60_001);
    await cache.get('a');
    expect(fetchOne).toHaveBeenCalledTimes(2);
  });

  it('asks again when told the ticket changed', async () => {
    const fetchOne = vi.fn((id: string) => Promise.resolve({ id }));
    const cache = createTicketCache(fetchOne, 60_000);
    await cache.get('a');
    cache.invalidate('a');
    await cache.get('a');
    expect(fetchOne).toHaveBeenCalledTimes(2);
  });

  it('shares one request between callers that ask at the same time', async () => {
    const fetchOne = vi.fn((id: string) => Promise.resolve({ id }));
    const cache = createTicketCache(fetchOne, 60_000);
    await Promise.all([cache.get('a'), cache.get('a'), cache.get('a')]);
    expect(fetchOne).toHaveBeenCalledTimes(1);
  });

  it('never keeps a failure, and a prefetch that fails is not an error of anyone', async () => {
    const fetchOne = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ id: 'a' });
    const cache = createTicketCache(fetchOne, 60_000);
    cache.prefetch('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(cache.peek('a')).toBeUndefined();
    expect(await cache.get('a')).toEqual({ id: 'a' });
  });

  it('forgets everything on request: what one agent opened is not there for the next one', async () => {
    const fetchOne = vi.fn((id: string) => Promise.resolve({ id }));
    const cache = createTicketCache(fetchOne, 60_000);
    await cache.get('a');
    cache.clear();
    expect(cache.peek('a')).toBeUndefined();
    await cache.get('a');
    expect(fetchOne).toHaveBeenCalledTimes(2);
  });
});
