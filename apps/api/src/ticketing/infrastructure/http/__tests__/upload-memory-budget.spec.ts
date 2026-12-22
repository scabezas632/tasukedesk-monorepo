import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPLOAD_WAIT_MS, UploadMemoryBudget } from '../upload-memory-budget.js';
import type { UploadHold } from '../upload-memory-budget.js';

const MIB = 1024 * 1024;

/** ADR-0162 §4: what customers upload at once never takes more memory than the budget. Sizes in MiB. */
describe('UploadMemoryBudget', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** One request that asks for `size`, and what it was answered so far. */
  const asking = (budget: UploadMemoryBudget, size: number) => {
    const connection = Object.assign(new EventEmitter(), { destroyed: false });
    const seen: { hold?: UploadHold | undefined; answered: boolean } = { answered: false };
    void budget.reserve(size * MIB, connection).then((hold) => Object.assign(seen, { hold, answered: true }));
    return { seen, close: () => Object.assign(connection, { destroyed: true }).emit('close') };
  };
  const settled = () => vi.advanceTimersByTimeAsync(0);

  it('lets in what fits and makes the next one wait until there is room, in order', async () => {
    const budget = new UploadMemoryBudget(100 * MIB);
    const [a, b, c] = [asking(budget, 60), asking(budget, 60), asking(budget, 10)];
    await settled();
    expect([a, b, c].map(({ seen }) => seen.answered)).toEqual([true, false, false]); // the small one does not jump the queue
    a.seen.hold?.release();
    await settled();
    expect([b, c].map(({ seen }) => seen.hold !== undefined)).toEqual([true, true]);
  });

  it('gives up after a while, and then lets in the ones behind it', async () => {
    const budget = new UploadMemoryBudget(100 * MIB);
    asking(budget, 60);
    const big = asking(budget, 60);
    await vi.advanceTimersByTimeAsync(UPLOAD_WAIT_MS - 1);
    const small = asking(budget, 10);
    await vi.advanceTimersByTimeAsync(1);
    expect(big.seen).toEqual({ answered: true, hold: undefined });
    expect(small.seen.hold).toBeDefined();
  });

  it('gives the room back when the connection closes, waiting or reading, and only once', async () => {
    const budget = new UploadMemoryBudget(100 * MIB);
    const reading = asking(budget, 100);
    const gone = asking(budget, 100);
    const next = asking(budget, 60);
    await settled();
    gone.close();
    reading.close();
    reading.seen.hold?.release();
    await settled();
    expect(gone.seen).toEqual({ answered: true, hold: undefined });
    expect(next.seen.hold).toBeDefined();
    const over = asking(budget, 60);
    await settled();
    expect(over.seen.answered).toBe(false); // the room of `reading` was not counted twice
  });

  it('takes no room for a connection that closed before it asked: its close is never heard again', async () => {
    const budget = new UploadMemoryBudget(100 * MIB);
    expect(await budget.reserve(100 * MIB, Object.assign(new EventEmitter(), { destroyed: true }))).toBeUndefined();
    const next = asking(budget, 100);
    await settled();
    expect(next.seen.hold).toBeDefined();
  });

  it('keeps the room of a file already in memory when its connection closes, until it is stored', async () => {
    const budget = new UploadMemoryBudget(100 * MIB);
    const storing = asking(budget, 100);
    const next = asking(budget, 100);
    await settled();
    expect(storing.seen.hold?.received()).toBe(true);
    storing.close();
    await settled();
    expect(next.seen.answered).toBe(false);
    storing.seen.hold?.release();
    await settled();
    expect(next.seen.hold).toBeDefined();
  });

  it('says that the connection closed while it was read', async () => {
    const closed = asking(new UploadMemoryBudget(100 * MIB), 100);
    await settled();
    closed.close();
    expect(closed.seen.hold?.received()).toBe(false);
  });

  it('never makes a small one wait, nor takes room for it, however full the budget is', async () => {
    const budget = new UploadMemoryBudget(100 * MIB);
    const big = asking(budget, 100);
    const waiting = asking(budget, 100);
    const small = asking(budget, 0.5);
    await settled();
    expect(small.seen.hold?.received()).toBe(true);
    small.seen.hold?.release();
    await settled();
    expect(waiting.seen.answered).toBe(false);
    big.seen.hold?.release();
    await settled();
    expect(waiting.seen.hold).toBeDefined();
  });

  it('lets in one larger than the whole budget when it is alone', async () => {
    const budget = new UploadMemoryBudget(100 * MIB);
    const huge = asking(budget, 500);
    await settled();
    expect(huge.seen.hold).toBeDefined();
  });
});
