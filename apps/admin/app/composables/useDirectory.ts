import { computed } from 'vue';
import { createLookup } from '../utils/directory';
import type { Directory } from '../utils/directory';

const EMPTY: Directory = { defaultNewStatusId: '', statuses: [], topics: [], teams: [], agents: [], companies: [] };

/**
 * The names behind the ids of the product in use (statuses, topics, teams, agents, companies), loaded once per product and shared by every screen through the key.
 * `ready` is false until they are there, so a screen can wait rather than show ids.
 */
export function useDirectory() {
  const api = useApi();
  const { productId } = useWorkspace();
  const { data, status, error, refresh } = useAsyncData(
    () => `directory-${productId.value ?? 'none'}`,
    () => (productId.value === undefined ? Promise.resolve(null) : api<Directory>(`/api/products/${productId.value}/directory`)),
    { watch: [productId] },
  );
  return {
    directory: computed(() => data.value ?? EMPTY),
    lookup: computed(() => createLookup(data.value ?? EMPTY)),
    ready: computed(() => data.value !== null && data.value !== undefined),
    status,
    error,
    refresh,
  };
}
