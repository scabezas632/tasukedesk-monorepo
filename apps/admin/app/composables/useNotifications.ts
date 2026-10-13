import { computed, ref, shallowRef } from 'vue';
import type { AgentNotification, AgentNotificationList, UnreadNotificationCount } from '@tasuke/sdk';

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

  async function fetchPage(after: string | null): Promise<void> {
    status.value = 'pending';
    try {
      const page = await api<AgentNotificationList>('/api/me/notifications', { query: { limit: PAGE_SIZE, ...(after === null ? {} : { cursor: after }) } });
      notices.value = after === null ? page.items : [...notices.value, ...page.items.filter((item) => !notices.value.some((known) => known.id === item.id))];
      cursor.value = page.nextCursor;
      unread.data.value = page.unreadCount;
      status.value = 'success';
    } catch {
      status.value = 'error';
    }
  }

  /** Marks one notice read. A notice the API no longer shows (the ticket left the agent's reach) leaves the list; the count is read again either way. */
  async function markRead(id: string): Promise<void> {
    try {
      await api(`/api/me/notifications/${id}/read`, { method: 'POST' });
      const at = new Date().toISOString();
      notices.value = notices.value.map((notice) => (notice.id === id && notice.readAt === null ? { ...notice, readAt: at } : notice));
    } catch {
      notices.value = notices.value.filter((notice) => notice.id !== id);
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
