<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, useId, useTemplateRef, watch } from 'vue';
import type { ReportCardTickets, TicketListItem } from '@tasuke/sdk';
import type { Lookup } from '../../../utils/directory';
import { formatDate } from '../../../utils/format';
import { problemCode } from '../../../utils/problem';
import { createTicketListStore } from '../../../utils/ticket-list-store';
import { ticketPath } from '../../../utils/ticket-links';
import QueueMore from '../../queue/QueueMore.vue';
import StatusSeal from '../../tickets/StatusSeal.vue';
import UiButton from '../../ui/UiButton.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiState from '../../ui/UiState.vue';
import { ticketTitle } from '../../../utils/ticket-people';

/**
 * The tickets behind a figure of a dashboard, beside it (ADR-0192 §6): the ones this agent may read, each one a link to itself. The API reads them again when they are asked, so they may differ a little
 * from a figure that has been on screen for a while. It takes the focus when it opens and whoever opened it gives it back.
 */
const props = defineProps<{ title: string; about: string; period: string; lookup: Lookup; fetchPage: (cursor?: string) => Promise<ReportCardTickets>; loadKey: string }>();
const emit = defineEmits<{ close: [] }>();
const { t, locale } = useI18n();
const headingId = useId();
const heading = useTemplateRef<HTMLElement>('heading');
const list = useTemplateRef<HTMLElement>('list');

const total = ref<number>();
type Store = ReturnType<typeof createTicketListStore<TicketListItem>>;
const store = shallowRef<Store>();
watch(
  () => props.loadKey,
  () => {
    total.value = undefined;
    const next = createTicketListStore<TicketListItem>(async (cursor) => {
      const page = await props.fetchPage(cursor);
      if (store.value === next) total.value = page.total;
      return page;
    });
    store.value = next;
    void next.load();
    void nextTick(() => heading.value?.focus());
  },
  { immediate: true },
);
onMounted(() => heading.value?.focus());

const state = computed(() => store.value?.state);
const statusOf = (ticket: TicketListItem) => ({ category: ticket.statusCategory, name: props.lookup.statusName(ticket.statusId) ?? t(`tickets.category.${ticket.statusCategory}`) });
</script>

<template>
  <aside
    class="report-tickets"
    :aria-labelledby="headingId"
    data-part="report-tickets"
    @keydown.esc="emit('close')"
  >
    <header class="report-tickets__head">
      <div class="report-tickets__title">
        <h2
          :id="headingId"
          ref="heading"
          tabindex="-1"
        >
          {{ about || title }}
        </h2>
        <p>
          <template v-if="about">
            {{ title }} ·
          </template>{{ period }}
        </p>
        <p
          v-if="total !== undefined"
          data-part="report-tickets-total"
          role="status"
        >
          {{ t('analytics.dashboards.tickets.total', { count: total }, total) }}
        </p>
      </div>
      <UiButton
        variant="icon"
        data-part="report-tickets-close"
        :aria-label="t('analytics.dashboards.tickets.close')"
        @click="emit('close')"
      >
        <UiIcon name="x" />
      </UiButton>
    </header>
    <div
      ref="list"
      class="report-tickets__list"
    >
      <UiState
        v-if="state?.status === 'error'"
        kind="error"
        :code="problemCode(state.error)"
      >
        <template #actions>
          <UiButton
            variant="secondary"
            @click="store?.load()"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiState>
      <UiState
        v-else-if="state?.status !== 'ready'"
        kind="loading"
        :title="t('common.loading')"
      />
      <p
        v-else-if="state.items.length === 0"
        class="report-tickets__empty"
      >
        {{ t('analytics.dashboards.tickets.empty') }}
      </p>
      <template v-else>
        <ul>
          <li
            v-for="ticket in state.items"
            :key="ticket.id"
          >
            <NuxtLink
              class="report-tickets__ticket"
              :to="ticketPath(ticket.id)"
              data-part="report-ticket"
            >
              <span class="report-tickets__number">{{ ticket.number }}</span>
              <span class="report-tickets__subject">{{ ticketTitle(ticket, t) || t('tickets.related.noSubject') }}</span>
              <span class="report-tickets__facts">
                <StatusSeal
                  :category="statusOf(ticket).category"
                  :name="statusOf(ticket).name"
                />
                <span>{{ formatDate(ticket.createdAt, locale) }}</span>
              </span>
            </NuxtLink>
          </li>
        </ul>
        <QueueMore
          :list="state"
          :scroller="list"
          @load-more="store?.loadMore()"
        />
      </template>
    </div>
  </aside>
</template>

<style scoped>
.report-tickets {
  display: flex;
  flex-direction: column;
  min-block-size: 0;
  overflow: hidden;
  background: var(--color-surface-pane);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-pane);
}

.report-tickets__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-4);
  border-block-end: 1px solid var(--color-line);
}

.report-tickets__title {
  display: grid;
  gap: 2px;
  min-inline-size: 0;
}

.report-tickets__title h2 {
  margin: 0;
  font-size: var(--text-md);
  overflow-wrap: anywhere;
}

.report-tickets__title p {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.report-tickets__list {
  flex: 1;
  min-block-size: 0;
  overflow-y: auto;
}

.report-tickets__list ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.report-tickets__list li + li {
  border-block-start: 1px solid var(--color-line);
}

.report-tickets__empty {
  margin: 0;
  padding: var(--space-4);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.report-tickets__ticket {
  display: grid;
  gap: 2px;
  padding: var(--space-3) var(--space-4);
  color: var(--color-ink);
  text-decoration: none;
}

.report-tickets__ticket:hover {
  background: var(--color-surface-sunken);
}

.report-tickets__ticket:focus-visible {
  outline-offset: -3px;
}

.report-tickets__number {
  font-family: var(--font-title);
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-action-text);
}

.report-tickets__subject {
  overflow-wrap: anywhere;
}

.report-tickets__facts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1) var(--space-3);
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
