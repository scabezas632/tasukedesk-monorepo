<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import type { Product, TicketListItem } from '@tasuke/sdk';
import { LINKED_PAGE_SIZE, linkedStatusWords, productNamesOf } from '../../utils/bulletin-tickets';
import type { Lookup } from '../../utils/directory';
import { createPagedList } from '../../utils/paged-list';
import type { PagedList } from '../../utils/paged-list';
import { problemCode, problemMessageKey } from '../../utils/problem';
import QueueMore from '../queue/QueueMore.vue';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiNotice from '../ui/UiNotice.vue';
import LinkedTicketRow from './LinkedTicketRow.vue';

/** ADR-0173 §5: every ticket linked to a bulletin that the agent sees, newest first, read each time it opens. `total` counts them all: the rest is only said. */
const props = defineProps<{ open: boolean; bulletinId: string; total: number; lookups: ReadonlyMap<string, Lookup>; products: readonly Product[] }>();
defineEmits<{ close: [] }>();
const { t, te } = useI18n();
const api = useApi();

const list = shallowRef<PagedList<TicketListItem>>();
watch(
  () => (props.open ? props.bulletinId : undefined),
  (bulletinId) => {
    list.value = bulletinId === undefined ? undefined : createPagedList<TicketListItem>({ api, url: '/api/tickets', limit: LINKED_PAGE_SIZE });
    void list.value?.load({ bulletinId, sort: 'newest' });
  },
  { immediate: true },
);
const items = computed(() => list.value?.state.items ?? []);
const paging = computed(() => ({ hasMore: list.value?.state.nextCursor !== null, loadingMore: list.value?.state.loadingMore ?? false, refreshing: false, loadMoreError: list.value?.state.loadMoreError }));
const productOf = computed(() => productNamesOf(items.value, props.products));
/** Known only once every page is read. */
const hidden = computed(() => (list.value?.state.status === 'ready' && list.value.state.nextCursor === null ? Math.max(0, props.total - items.value.length) : 0));
</script>

<template>
  <UiDialog
    :open="open"
    :title="t('shirase.bulletins.linked.title')"
    sheet
    @close="$emit('close')"
  >
    <div
      v-if="list"
      class="all"
      data-part="linked-all"
    >
      <p
        v-if="list.state.status === 'loading'"
        class="cfg-muted"
        role="status"
      >
        {{ t('common.loading') }}
      </p>
      <UiNotice
        v-else-if="list.state.status === 'error'"
        tone="error"
        compact
      >
        {{ t(problemMessageKey(problemCode(list.state.error), (key) => te(key))) }}
        <template #actions>
          <UiButton
            variant="secondary"
            @click="list.load()"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiNotice>
      <template v-else>
        <ul
          v-if="items.length > 0"
          class="all__list"
        >
          <LinkedTicketRow
            v-for="ticket in items"
            :key="ticket.id"
            :ticket="ticket"
            :status="linkedStatusWords(ticket, lookups, t)"
            :product="productOf(ticket.productId)"
          />
        </ul>
        <QueueMore
          :list="paging"
          @load-more="list.loadMore()"
        />
        <p
          v-if="hidden > 0"
          class="cfg-muted all__hidden"
          data-part="linked-hidden"
        >
          {{ items.length === 0 ? t('shirase.bulletins.linked.noneVisible', { count: hidden }, hidden) : t('shirase.bulletins.linked.others', { count: hidden }, hidden) }}
        </p>
      </template>
    </div>
  </UiDialog>
</template>

<style scoped>
.all {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.all p {
  margin: 0;
}

.all__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.all__hidden {
  font-size: var(--text-sm);
}
</style>
