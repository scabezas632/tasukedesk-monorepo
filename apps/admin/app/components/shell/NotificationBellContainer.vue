<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import NotificationBell from './NotificationBell.vue';
import { accountBellItems, accountPathOf, bellItems, grewFrom, mergeBellItems, NOTIFICATION_POLL_MS, ticketPathOf, totalUnread } from '../../utils/notifications';

/**
 * The bell's container (SP-17, ADR-0102 §3.6, §6.3): it polls both unread counts while the tab is visible (`usePolling` stops when it is hidden and catches up when it
 * comes back), reads both lists when the bell opens and shows them as one, and opens a notice: a ticket's in the inbox of its product, one without a ticket where
 * `accountPathOf` says, each marked read at its own endpoint first. When the count grows, the new notices the agent did not silence on `PANEL` also pop up and sound; all stay in the bell.
 */
withDefaults(defineProps<{ align?: 'start' | 'end' }>(), { align: 'start' });

const tickets = useNotifications();
const mine = useAccountNotices();
const { agent, productList, productId, selectProduct } = useWorkspace();
const providers = useFetch<ReadonlyArray<{ name: string; label: string }>>('/api/auth/providers', { key: 'bell-providers', $fetch: useApi(), lazy: true, default: () => [] });
const context = { name: () => agent.value?.displayName ?? '', providers: () => providers.data.value ?? [] };
const alerts = useNoticeAlerts(context);

const unreadCount = computed(() => totalUnread(tickets.unreadCount.value, mine.unreadCount.value));
usePolling(() => void Promise.all([tickets.refreshCount(), mine.refreshCount()]), NOTIFICATION_POLL_MS);
onMounted(() => void alerts.check()); // the first look: what is there now is not news
watch(unreadCount, (after, before) => {
  if (grewFrom(before, after)) void alerts.check();
});

const open = ref(false);
const load = (): Promise<unknown> => Promise.all([tickets.load(), mine.load()]);
watch(open, (isOpen) => {
  if (isOpen) void load();
});
const items = computed(() => mergeBellItems(bellItems(tickets.notices.value, productList.value), accountBellItems(mine.notices.value, { name: context.name(), providers: context.providers() })));
/** The ticket notices decide the state: the agent's own are few, and a failed read of them leaves the ticket notices on view. */
const status = computed(() => (tickets.status.value === 'success' && mine.status.value === 'pending' ? 'pending' : tickets.status.value));
const hasMore = computed(() => tickets.hasMore.value || mine.hasMore.value);
const more = (): Promise<unknown> => Promise.all([tickets.hasMore.value ? tickets.more() : undefined, mine.hasMore.value ? mine.more() : undefined]);
const markAll = (): Promise<unknown> => Promise.all([tickets.markAll(), mine.markAll()]);

async function select(id: string): Promise<void> {
  const own = mine.notices.value.find((candidate) => candidate.id === id);
  if (own !== undefined) {
    open.value = false;
    if (own.readAt === null) await mine.markRead(id);
    await navigateTo(accountPathOf(own));
    return;
  }
  const notice = tickets.notices.value.find((candidate) => candidate.id === id);
  if (notice === undefined) return;
  open.value = false;
  if (notice.readAt === null) await tickets.markRead(id);
  if (notice.productId !== productId.value) selectProduct(notice.productId);
  await navigateTo(ticketPathOf(notice));
}
</script>

<template>
  <NotificationBell
    v-model:open="open"
    :unread-count="unreadCount"
    :items="items"
    :status="status"
    :has-more="hasMore"
    :align="align"
    @select="select"
    @mark-all="markAll"
    @retry="load"
    @more="more"
  />
</template>
