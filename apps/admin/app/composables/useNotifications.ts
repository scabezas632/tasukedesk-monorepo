import { computed, ref, shallowRef } from 'vue';
import type { AgentNotification, AgentNotificationList, UnreadNotificationCount } from '@tasuke/sdk';
import { problemCode } from '../utils/problem';

const PAGE_SIZE = 20;

/**
 * The agent's personal notices (SP-17) for the bell. The unread count is one keyed read shared by whoever shows it (`forgetAgentData` clears it with the rest when the agent
 * changes); the list is read when the bell opens, a page at a time. The API decides whose notices they are and hides those of tickets the agent no longer sees.
 */
export function useNotifications() {
  const api = useApi();
  const { agent } = useWorkspace();
  const unread = useAsyncData<number | null>(
    'notifications-unread',
    async () => (agent.value === undefined ? null : (await api<UnreadNotificationCount>('/api/me/notifications/unread-count')).unreadCount),
    { watch: [() => agent.value?.id] },
  );
  const notices = shallowRef<AgentNotification[]>([]);
  const cursor = ref<string | null>(null);
  const status = ref<'idle' | 'pending' | 'success' | 'error'>('idle');
  /** Each first page starts a new generation: an answer of an older one (a next page asked for before the bell was opened again) is ignored. */
  let generation = 0;
  /** The generation whose next page is on its way, if any: one at a time per opening, and a page of an earlier opening neither blocks nor frees the guard of this one. */
  let pagingGeneration: number | undefined;

  async function fetchPage(after: string | null): Promise<void> {
    if (after === null) generation += 1;
    else if (pagingGeneration === generation) return; // one next page at a time
    const mine = generation;
    if (after !== null) pagingGeneration = mine;
    status.value = 'pending';
    try {
      const page = await api<AgentNotificationList>('/api/me/notifications', { query: { limit: PAGE_SIZE, ...(after === null ? {} : { cursor: after }) } });
      if (mine !== generation) return;
      notices.value = after === null ? page.items : [...notices.value, ...page.items.filter((item) => !notices.value.some((known) => known.id === item.id))];
      cursor.value = page.nextCursor;
      unread.data.value = page.unreadCount;
      status.value = 'success';
    } catch {
      if (mine === generation) status.value = 'error';
    } finally {
      if (after !== null && pagingGeneration === mine) pagingGeneration = undefined;
    }
  }

  /**
   * Marks one notice read. A notice the API no longer shows (404: the ticket left the agent's reach) leaves the list; any other failure (the network, a 5xx, an
   * ended session) leaves it as it was, unread. The count is read again either way.
   */
  async function markRead(id: string): Promise<void> {
    try {
      await api(`/api/me/notifications/${id}/read`, { method: 'POST' });
      const at = new Date().toISOString();
      notices.value = notices.value.map((notice) => (notice.id === id && notice.readAt === null ? { ...notice, readAt: at } : notice));
    } catch (error) {
      if (problemCode(error) === 'NOTIFICATION_NOT_FOUND') notices.value = notices.value.filter((notice) => notice.id !== id);
    }
    await unread.refresh();
  }

  /** Marks every notice read. When the API refuses or cannot be reached nothing changes on screen but the count, which is read again. */
  async function markAll(): Promise<void> {
    try {
      await api('/api/me/notifications/read-all', { method: 'POST' });
    } catch {
      await unread.refresh();
      return;
    }
    const at = new Date().toISOString();
    notices.value = notices.value.map((notice) => (notice.readAt === null ? { ...notice, readAt: at } : notice));
    unread.data.value = 0;
  }

  return {
    unreadCount: computed(() => unread.data.value ?? null),
    refreshCount: (): Promise<void> => unread.refresh(),
    notices,
    status,
    hasMore: computed(() => cursor.value !== null),
    load: (): Promise<void> => fetchPage(null),
    more: (): Promise<void> => fetchPage(cursor.value),
    markRead,
    markAll,
  };
}
