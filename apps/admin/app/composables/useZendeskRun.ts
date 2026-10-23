import type { ZendeskImportRun } from '@tasuke/sdk';
import { isRunActive } from '../utils/zendesk-import';
import { startPolling } from './usePolling';

export interface ZendeskRunWatch {
  /** Asks for the run now (on opening the page, after starting or cancelling one), and polls while it is active. */
  refresh(): Promise<void>;
  /** Stops for good (the page goes). */
  stop(): void;
}

/** The longest wait between two retries of a read that failed while nothing polls. */
const MAX_RETRY_MS = 60_000;

/**
 * ADR-0079 §5: follows the run of the organization. Each answer goes to `onRun`; while the run is queued or running it is asked again every `intervalMs` (paused while the tab is
 * hidden), and once it is over nothing more is asked. A failed read goes to `onError`: the polling goes on if it was on, and otherwise the read is tried again after `intervalMs`,
 * twice as long after each failure in a row (at most a minute), so a transient error on opening the page still ends up following an active run. A tick never overlaps a read
 * still on its way; a `refresh` asked meanwhile waits for it and reads again, so a caller awaiting it (after a start or a cancel) sees the run as it is now.
 */
export function watchZendeskRun(read: () => Promise<ZendeskImportRun | null>, onRun: (run: ZendeskImportRun | null) => void, options: { readonly intervalMs: number; readonly onError?: (error: unknown) => void }): ZendeskRunWatch {
  let halt: (() => void) | undefined;
  let current: Promise<void> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let stopped = false;

  const follow = (active: boolean): void => {
    if (active && halt === undefined && !stopped) halt = startPolling(() => void tick(), options.intervalMs);
    if (!active && halt !== undefined) {
      halt();
      halt = undefined;
    }
  };
  const cancelRetry = (): void => {
    if (retry !== undefined) clearTimeout(retry);
    retry = undefined;
  };
  const retryLater = (): void => {
    cancelRetry();
    if (stopped || halt !== undefined) return; // the polling asks again by itself
    retry = setTimeout(() => {
      retry = undefined;
      void tick();
    }, Math.min(options.intervalMs * 2 ** (failures - 1), MAX_RETRY_MS));
  };
  async function readOnce(): Promise<void> {
    try {
      const run = await read();
      if (stopped) return;
      failures = 0;
      cancelRetry();
      onRun(run);
      follow(isRunActive(run));
    } catch (error) {
      if (stopped) return;
      failures += 1;
      options.onError?.(error);
      retryLater();
    }
  }
  function ask(): Promise<void> {
    const reading = readOnce().finally(() => {
      if (current === reading) current = undefined;
    });
    current = reading;
    return reading;
  }
  /** A tick of the polling or of a retry: skipped while a read is on its way. */
  function tick(): Promise<void> {
    if (stopped || current !== undefined) return Promise.resolve();
    return ask();
  }
  async function refresh(): Promise<void> {
    if (stopped) return;
    if (current !== undefined) {
      await current;
      if (current !== undefined) return current; // another refresh began a read after this one was asked
    }
    return ask();
  }
  return {
    refresh,
    stop: () => {
      stopped = true;
      cancelRetry();
      follow(false);
    },
  };
}
