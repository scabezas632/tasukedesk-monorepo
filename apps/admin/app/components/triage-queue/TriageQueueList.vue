<script setup lang="ts">
import type { TriageTicketListItem } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import type { ListPaging } from '../../utils/ticket-list-store';
import QueueMore from '../queue/QueueMore.vue';
import PriorityTape from '../tickets/PriorityTape.vue';

/**
 * The triage queue (ADR-0018), one line per ticket that arrived without a product: the priority tape with the wait, the `TRI-` number that opens it, what it is about and who wrote.
 * The order is the API's (URGENT first, then the longest wait). Presentational: the page fetches and pages.
 */
defineProps<{ items: readonly TriageTicketListItem[]; now: number; paging: ListPaging }>();
defineEmits<{ 'load-more': [] }>();
const { t, locale } = useI18n();
</script>

<template>
  <div class="triage">
    <ul
      class="triage__list"
      data-part="triage-list"
    >
      <li
        v-for="item in items"
        :key="item.id"
        class="triage__row"
        :data-ticket-id="item.id"
      >
        <PriorityTape
          :priority="item.priority"
          :last-message-at="item.lastMessageAt"
          :now="now"
        />
        <div class="triage__summary">
          <NuxtLink
            class="triage__number"
            data-part="number"
            :to="`/triage/${item.id}`"
          >{{ item.number }}</NuxtLink>
          <span
            v-if="item.subject"
            class="triage__subject"
          >{{ item.subject }}</span>
          <span class="triage__excerpt">{{ item.contentWithheld ? t('tickets.frozen.title') : item.excerpt }}</span>
        </div>
        <div class="triage__meta">
          <span data-part="requester">{{ item.contentWithheld ? t('tickets.frozen.person') : item.contact.displayName }}</span>
          <span class="triage__muted">{{ t('triageQueue.received', { date: formatDate(item.createdAt, locale) }) }}</span>
        </div>
      </li>
    </ul>
    <QueueMore
      :list="paging"
      @load-more="$emit('load-more')"
    />
  </div>
</template>

<style scoped>
.triage {
  display: grid;
  gap: var(--space-4);
}

.triage__list {
  display: grid;
  margin: 0;
  padding: 0;
  overflow: clip;
  list-style: none;
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised); /* one raised sheet; its rows stay flat */
}

.triage__row:last-child {
  border-bottom: 0;
}

.triage__row {
  position: relative;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: var(--space-3);
  align-items: center;
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-line);
  background: var(--color-surface);
}

.triage__summary {
  display: grid;
  min-width: 0;
}

.triage__number {
  color: var(--color-ink);
  font-weight: 700;
}

/* The number is the link; its hit area covers the whole row. */
.triage__number::after {
  content: '';
  position: absolute;
  inset: 0;
}

.triage__number:focus-visible {
  outline: var(--focus-ring);
}

.triage__subject,
.triage__excerpt {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.triage__excerpt,
.triage__muted {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.triage__meta {
  display: grid;
  justify-items: end;
  font-size: var(--text-sm);
}

@media (max-width: 47.99rem) {
  .triage__row {
    grid-template-columns: auto minmax(0, 1fr);
  }

  .triage__meta {
    grid-column: 2;
    justify-items: start;
  }
}
</style>
