import { ref } from 'vue';
import type { Directory } from '../utils/directory';
import { readMoveDestinations } from '../utils/ticket-move';
import type { MoveDestination } from '../utils/ticket-move';

/**
 * The products a ticket can be moved to (ADR-0095 section 2), read when the dialog opens: `destinations` and its `status`, and `read` for the product of the ticket.
 * Interim source: the other products the agent works in (`useWorkspace`), each with the topics of its directory. Task T9b replaces the body of `read` with the API's
 * list of destinations; the dialog and its parent keep this shape. Each read takes the next number: only the answer of the latest one is kept.
 */
export function useMoveDestinations() {
  const api = useApi();
  const { productList } = useWorkspace();
  const destinations = ref<MoveDestination[]>([]);
  const status = ref<'loading' | 'ready' | 'error'>('loading');
  let generation = 0;

  async function read(ownProductId: string): Promise<void> {
    const mine = ++generation;
    destinations.value = [];
    status.value = 'loading';
    try {
      const found = await readMoveDestinations(productList.value, ownProductId, async (productId) => (await api<Directory | undefined>(`/api/products/${encodeURIComponent(productId)}/directory`))?.topics ?? []);
      if (mine !== generation) return;
      destinations.value = found;
      status.value = 'ready';
    } catch {
      if (mine === generation) status.value = 'error';
    }
  }

  return { destinations, status, read };
}
