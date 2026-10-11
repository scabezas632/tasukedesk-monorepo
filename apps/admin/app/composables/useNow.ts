import { ref } from 'vue';
import { usePolling } from './usePolling';

/** The current time as a ref that moves every `intervalMs` while the tab is visible; the waiting time of every band reads it, so they all age together. */
export function useNow(intervalMs = 30_000) {
  const now = ref(Date.now());
  usePolling(() => (now.value = Date.now()), intervalMs);
  return now;
}
