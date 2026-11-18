import { ref } from 'vue';
import type { TicketMoveTargetList } from '@tasuke/sdk';
import { readMoveDestinations } from '../utils/ticket-move';
import type { MoveDestination } from '../utils/ticket-move';

/**
 * The products a ticket can be moved to (ADR-0095 section 2), read when the dialog opens: `destinations` and its `status`, and `read` for the product of the ticket.
 * The source is the organization's list of destinations (`/api/ticket-move-targets`), which any agent reads: the mover needs no role in the destination. «Dividir»
 * toward another product (ADR-0095 section 10) chooses from the same list. Each read takes the next number: only the answer of the latest one is kept.
 */
export function useMoveDestinations() {
  const api = useApi();
  const destinations = ref<MoveDestination[]>([]);
  const status = ref<'loading' | 'ready' | 'error'>('loading');
  let generation = 0;

  /** With the `groupId` of a ticket that entered through a product group, only the products of that group (ADR-0116 §13). */
  async function read(ownProductId: string, groupId: string | null = null): Promise<void> {
    const mine = ++generation;
    destinations.value = [];
    status.value = 'loading';
    try {
      const found = await readMoveDestinations(ownProductId, () =>
        groupId === null ? api<TicketMoveTargetList>('/api/ticket-move-targets') : api<TicketMoveTargetList>('/api/ticket-move-targets', { query: { groupId } }),
      );
      if (mine !== generation) return;
      destinations.value = found;
      status.value = 'ready';
    } catch {
      if (mine === generation) status.value = 'error';
    }
  }

  return { destinations, status, read };
}
