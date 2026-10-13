<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import NotificationBell from './NotificationBell.vue';
import { bellItems, NOTIFICATION_POLL_MS, ticketPathOf } from '../../utils/notifications';

/**
 * The bell's container (SP-17): it polls the unread count while the tab is visible (`usePolling` stops when it is hidden and catches up when it comes back), reads the list
 * when the bell opens, and opens a notice's ticket: read first, then the ticket in the inbox of its product.
 */
withDefaults(defineProps<{ align?: 'start' | 'end' }>(), { align: 'start' });

const { unreadCount, refreshCount, notices, status, hasMore, load, more, markRead, markAll } = useNotifications();
const { productList, productId, selectProduct } = useWorkspace();
usePolling(() => void refreshCount(), NOTIFICATION_POLL_MS);

const open = ref(false);
watch(open, (isOpen) => {
  if (isOpen) void load();
});
const items = computed(() => bellItems(notices.value, productList.value));

async function select(id: string): Promise<void> {
  const notice = notices.value.find((candidate) => candidate.id === id);
  if (notice === undefined) return;
  open.value = false;
  if (notice.readAt === null) await markRead(id);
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
