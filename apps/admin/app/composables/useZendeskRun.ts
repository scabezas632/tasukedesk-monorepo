import type { ZendeskImportRun } from '@tasuke/sdk';
import { isRunActive } from '../utils/zendesk-import';
import { startPolling } from './usePolling';

export interface ZendeskRunWatch {
  /** Asks for the run now (on opening the page, after starting or cancelling one), and polls while it is active. */
  refresh(): Promise<void>;
  /** Stops for good (the page goes). */
  stop(): void;
}

/**
 * ADR-0079 §5: follows the run of the organization. Each answer goes to `onRun`; while the run is queued or running it is asked again every `intervalMs` (paused while the tab is
 * hidden), and once it is over nothing more is asked. A failed read goes to `onError` and the polling goes on: the run keeps running on the server whatever the page sees.
 * A tick never overlaps a read still on its way.
 */
export function watchZendeskRun(read: () => Promise<ZendeskImportRun | null>, onRun: (run: ZendeskImportRun | null) => void, options: { readonly intervalMs: number; readonly onError?: (error: unknown) => void }): ZendeskRunWatch {
  let halt: (() => void) | undefined;
  let inFlight = false;
  let stopped = false;

  const follow = (active: boolean): void => {
    if (active && halt === undefined && !stopped) halt = startPolling(() => void ask(), options.intervalMs);
    if (!active && halt !== undefined) {
      halt();
      halt = undefined;
    }
  };
  async function ask(): Promise<void> {
    if (inFlight || stopped) return;
    inFlight = true;
    try {
      const run = await read();
      if (stopped) return;
      onRun(run);
      follow(isRunActive(run));
    } catch (error) {
      options.onError?.(error);
    } finally {
      inFlight = false;
    }
  }
  return {
    refresh: ask,
    stop: () => {
      stopped = true;
      follow(false);
    },
  };
}
