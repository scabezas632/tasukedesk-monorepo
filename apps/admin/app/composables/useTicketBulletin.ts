import { shallowRef, watch } from 'vue';
import type { AgentTicketView, Bulletin } from '@tasuke/sdk';

/** ADR-0173 §5: the bulletin the open ticket is linked to, read once per ticket: more are linked to it between one and the next. `undefined` until it is read, and when it cannot be. */
export function useTicketBulletin(ticket: () => Pick<AgentTicketView, 'id' | 'bulletinId'> | undefined) {
  const api = useApi();
  const bulletin = shallowRef<Bulletin>();
  let request = 0;
  watch(
    [() => ticket()?.id, () => ticket()?.bulletinId],
    async ([, id]) => {
      const mine = (request += 1);
      bulletin.value = undefined;
      if (!id) return;
      try {
        const read = await api<Bulletin>(`/api/bulletins/${encodeURIComponent(id)}`);
        if (mine === request) bulletin.value = read;
      } catch {
        // Its tag says «Comunicado», and its page why it cannot be read.
      }
    },
    { immediate: true },
  );
  return bulletin;
}
