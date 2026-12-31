import { computed, ref, shallowRef } from 'vue';
import type { AccountNotice, AccountNoticeList, UnreadNotificationCount } from '@tasuke/sdk';

const PAGE_SIZE = 20;

/**
 * ADR-0102 §3.6: the agent's notices that name no ticket (`AGENT_RENAMED`, `MAINTENANCE_DUE`, `INCIDENT_DRAFTED`, `PERSONAL_DATA_REQUEST_DUE`, `PERSONAL_DATA_ERASURE`) and so live apart from the ticket notices (`GET /v1/me/account-notices`).
 * The bell merges both: its badge adds this count, its list these notices. The count is one keyed read shared by whoever shows it; the list is read when the bell opens.
 */
export function useAccountNotices() {
  const api = useApi();
  const { agent } = useWorkspace();
  const unread = useAsyncData<number | null>(
    'account-notices-unread',
    async () => (agent.value === undefined ? null : (await api<UnreadNotificationCount>('/api/me/account-notices/unread-count')).unreadCount),
    { watch: [() => agent.value?.id] },
  );
  const notices = shallowRef<AccountNotice[]>([]);
  const cursor = ref<string | null>(null);
  const status = ref<'idle' | 'pending' | 'success' | 'error'>('idle');
  /** Each first page starts a new generation: the answer of an older one is ignored. */
  let generation = 0;

  async function fetchPage(after: string | null): Promise<void> {
    if (after === null) generation += 1;
    const mine = generation;
    status.value = 'pending';
    try {
      const page = await api<AccountNoticeList>('/api/me/account-notices', { query: { limit: PAGE_SIZE, ...(after === null ? {} : { cursor: after }) } });
      if (mine !== generation) return;
      notices.value = after === null ? page.items : [...notices.value, ...page.items.filter((item) => !notices.value.some((known) => known.id === item.id))];
      cursor.value = page.nextCursor;
      unread.data.value = page.unreadCount;
      status.value = 'success';
    } catch {
      if (mine === generation) status.value = 'error';
    }
  }

  const readNow = (id: string, at: string): void => {
    notices.value = notices.value.map((notice) => (notice.id === id && notice.readAt === null ? { ...notice, readAt: at } : notice));
  };

  /** Marks one read; a failure leaves it unread. The count is read again either way. */
  async function markRead(id: string): Promise<void> {
    try {
      await api(`/api/me/account-notices/${id}/read`, { method: 'POST' });
      readNow(id, new Date().toISOString());
    } catch {
      // stays unread: the count below says what the API holds
    }
    await unread.refresh();
  }

  /** Marks read every unread one the bell shows (the API has no «all» for them, and they are few); then the count is read again. */
  async function markAll(): Promise<void> {
    const at = new Date().toISOString();
    for (const notice of notices.value.filter((candidate) => candidate.readAt === null)) {
      try {
        await api(`/api/me/account-notices/${notice.id}/read`, { method: 'POST' });
        readNow(notice.id, at);
      } catch {
        // stays unread
      }
    }
    await unread.refresh();
  }

  return {
    unreadCount: computed(() => unread.data.value ?? null),
    refreshCount: (): Promise<void> => unread.refresh(),
    notices,
    status,
    hasMore: computed(() => cursor.value !== null),
    load: (): Promise<void> => fetchPage(null),
    more: (): Promise<void> => (cursor.value === null ? Promise.resolve() : fetchPage(cursor.value)),
    markRead,
    markAll,
  };
}
