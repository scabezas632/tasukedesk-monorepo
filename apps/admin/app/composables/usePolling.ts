import { onBeforeUnmount, onMounted } from 'vue';

/**
 * Calls `callback` every `intervalMs` while the tab is visible. Hidden, it stops; coming back it catches up at once if a whole interval went by, and then goes on.
 * Returns the function that stops it for good.
 */
export function startPolling(callback: () => void, intervalMs: number): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  let last = Date.now();

  const tick = (): void => {
    last = Date.now();
    callback();
  };
  const run = (): void => {
    timer = setInterval(tick, intervalMs);
  };
  const halt = (): void => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') return halt();
    halt();
    if (Date.now() - last >= intervalMs) tick();
    run();
  };

  document.addEventListener('visibilitychange', onVisibility);
  if (document.visibilityState !== 'hidden') run();
  return () => {
    halt();
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

/** `startPolling` for a component: it starts when the component is mounted and stops when it goes. */
export function usePolling(callback: () => void, intervalMs: number): void {
  let stop: (() => void) | undefined;
  onMounted(() => {
    stop = startPolling(callback, intervalMs);
  });
  onBeforeUnmount(() => stop?.());
}
