// @vitest-environment happy-dom
import type { ZendeskImportRun } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aRun } from '../../test-support/zendesk';
import { watchZendeskRun } from '../useZendeskRun';

/** ADR-0079 §5: the page asks for the run of the organization when it opens and polls it every few seconds while it is active, never after. */
const setVisibility = (state: 'visible' | 'hidden'): void => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

let answers: Array<ZendeskImportRun | null | Error>;
let read: ReturnType<typeof vi.fn<() => Promise<ZendeskImportRun | null>>>;
let seen: Array<ZendeskImportRun | null>;
beforeEach(() => {
  vi.useFakeTimers();
  setVisibility('visible');
  seen = [];
  answers = [];
  read = vi.fn((): Promise<ZendeskImportRun | null> => {
    const next = answers.length > 1 ? answers.shift() : answers[0];
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next ?? null);
  });
});
afterEach(() => vi.useRealTimers());

describe('following the run of the organization', () => {
  it('resumes an active run found on opening and polls it every interval until it is over', async () => {
    answers = [aRun({ state: 'QUEUED' }), aRun({ state: 'RUNNING' }), aRun({ state: 'COMPLETED' })];
    const watch = watchZendeskRun(read, (run) => seen.push(run), { intervalMs: 3000 });

    await watch.refresh();
    expect(seen.map((run) => run?.state)).toEqual(['QUEUED']);

    await vi.advanceTimersByTimeAsync(3000);
    expect(seen.map((run) => run?.state)).toEqual(['QUEUED', 'RUNNING']);
    await vi.advanceTimersByTimeAsync(3000);
    expect(seen.map((run) => run?.state)).toEqual(['QUEUED', 'RUNNING', 'COMPLETED']);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(read).toHaveBeenCalledTimes(3); // over: nothing more is asked
    watch.stop();
  });

  it('asks once and does not poll when no run is active', async () => {
    answers = [null];
    const watch = watchZendeskRun(read, (run) => seen.push(run), { intervalMs: 3000 });

    await watch.refresh();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(read).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([null]);
    watch.stop();
  });

  it('starts polling when a refresh finds a run that was just started', async () => {
    answers = [aRun({ state: 'COMPLETED' })];
    const watch = watchZendeskRun(read, (run) => seen.push(run), { intervalMs: 3000 });
    await watch.refresh();
    await vi.advanceTimersByTimeAsync(9000);
    expect(read).toHaveBeenCalledTimes(1);

    answers = [aRun({ state: 'QUEUED' }), aRun({ state: 'RUNNING' })];
    await watch.refresh();
    await vi.advanceTimersByTimeAsync(3000);

    expect(read).toHaveBeenCalledTimes(3);
    expect(seen.at(-1)?.state).toBe('RUNNING');
    watch.stop();
  });

  it('keeps polling through a failed read and says it failed', async () => {
    const failures: unknown[] = [];
    answers = [aRun({ state: 'RUNNING' }), new Error('offline'), aRun({ state: 'COMPLETED' })];
    const watch = watchZendeskRun(read, (run) => seen.push(run), { intervalMs: 3000, onError: (error) => failures.push(error) });

    await watch.refresh();
    await vi.advanceTimersByTimeAsync(3000);
    expect(failures).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(3000);

    expect(seen.map((run) => run?.state)).toEqual(['RUNNING', 'COMPLETED']);
    watch.stop();
  });

  // P5 review: a first read that failed never started the polling, so an active run was not followed after a transient error.
  it('retries a failed read that left no polling, backing off, until it answers; then follows the active run', async () => {
    const failures: unknown[] = [];
    answers = [new Error('offline'), new Error('offline'), aRun({ state: 'RUNNING' }), aRun({ state: 'COMPLETED' })];
    const watch = watchZendeskRun(read, (run) => seen.push(run), { intervalMs: 3000, onError: (error) => failures.push(error) });

    await watch.refresh();
    expect(failures).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(failures).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(3000);
    expect(read).toHaveBeenCalledTimes(2); // backed off: the second retry waits twice as long
    await vi.advanceTimersByTimeAsync(3000);
    expect(seen.map((run) => run?.state)).toEqual(['RUNNING']);
    await vi.advanceTimersByTimeAsync(3000);

    expect(seen.map((run) => run?.state)).toEqual(['RUNNING', 'COMPLETED']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(4);
    watch.stop();
  });

  it('stops retrying when the page goes', async () => {
    answers = [new Error('offline')];
    const watch = watchZendeskRun(read, (run) => seen.push(run), { intervalMs: 3000 });
    await watch.refresh();

    watch.stop();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(read).toHaveBeenCalledTimes(1);
  });

  // P5 review: a refresh asked while a poll was on its way returned at once, so a caller awaiting it after a start or a cancel saw the run as it was before.
  it('makes a refresh asked during a read wait for it and read again', async () => {
    let release: ((run: ZendeskImportRun) => void) | undefined;
    const slow = vi.fn((): Promise<ZendeskImportRun | null> => (slow.mock.calls.length === 1 ? new Promise((resolve) => (release = resolve)) : Promise.resolve(aRun({ state: 'RUNNING', cancelRequested: true }))));
    const watch = watchZendeskRun(slow, (run) => seen.push(run), { intervalMs: 3000 });

    const first = watch.refresh();
    let refreshed = false;
    const second = watch.refresh().then(() => (refreshed = true));
    await Promise.resolve();
    expect(refreshed).toBe(false);
    release?.(aRun({ state: 'RUNNING' }));
    await first;
    await second;

    expect(slow).toHaveBeenCalledTimes(2);
    expect(seen.at(-1)?.cancelRequested).toBe(true);
    watch.stop();
  });

  it('stops for good when the page goes', async () => {
    answers = [aRun({ state: 'RUNNING' })];
    const watch = watchZendeskRun(read, (run) => seen.push(run), { intervalMs: 3000 });
    await watch.refresh();

    watch.stop();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(read).toHaveBeenCalledTimes(1);
  });
});
