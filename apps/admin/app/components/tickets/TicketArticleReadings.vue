<script setup lang="ts">
import { shallowRef, useId, watch } from 'vue';
import type { TicketArticleReading, TicketArticleReadingList } from '@tasuke/sdk';
import { formatRecentDateTime } from '../../utils/format';

/**
 * ADR-0170 §4: the articles the customer opened in the day before the ticket, with when and what they answered: in the widget, whether it solved their request; in the academy, where
 * nobody is asked that, whether it helped. So the agent does not send them back to what they already read. An article opens in another tab: leaving the ticket would drop the reply being written. One that is not published any more has no link, because it opens only for who
 * writes in Dojo. Nothing shows for a ticket without readings.
 */
const props = defineProps<{ ticketId: string; now: number }>();
const { t, locale } = useI18n();
const api = useApi();
const headingId = useId();

const items = shallowRef<readonly TicketArticleReading[]>([]);
let generation = 0;
watch(
  () => props.ticketId,
  async (ticketId) => {
    const mine = ++generation;
    items.value = [];
    try {
      const answer = await api<TicketArticleReadingList>(`/api/knowledge/tickets/${encodeURIComponent(ticketId)}/readings`);
      if (mine === generation) items.value = answer.items;
    } catch {
      // A courtesy of the pane: the ticket works without it, so a failed read shows nothing.
    }
  },
  { immediate: true },
);

const answerKey = ({ place, resolved }: TicketArticleReading): string =>
  `tickets.detail.articleReadings.${place === 'ACADEMY' ? 'academy' : 'answer'}.${resolved === null ? 'none' : resolved ? 'yes' : 'no'}`;
</script>

<template>
  <section
    v-if="items.length > 0"
    class="ticket-readings"
    data-part="ticket-article-readings"
    :aria-labelledby="headingId"
  >
    <h3
      :id="headingId"
      class="ticket-readings__title"
    >
      {{ t('tickets.detail.articleReadings.title') }}
    </h3>
    <ul class="ticket-readings__list">
      <li
        v-for="item in items"
        :key="item.articleId"
        class="ticket-readings__item"
        data-part="article-reading"
      >
        <NuxtLink
          v-if="item.published"
          class="ticket-readings__article"
          :to="`/dojo/articles/${item.articleId}`"
          target="_blank"
          rel="noopener noreferrer"
        >
          {{ item.title }} <span class="sr-only">{{ t('tickets.detail.articleReadings.opensInNewTab') }}</span>
        </NuxtLink>
        <span
          v-else
          class="ticket-readings__article"
        >{{ item.title }}</span>
        <span
          class="ticket-readings__answer"
          data-part="article-reading-answer"
        >{{ formatRecentDateTime(item.readAt, now, locale) }} · {{ t(answerKey(item)) }}</span>
        <span
          v-if="!item.published"
          class="ticket-readings__answer"
        >{{ t('tickets.detail.articleReadings.unpublished') }}</span>
      </li>
    </ul>
  </section>
</template>

<style scoped>
/* A section of the ticket pane like its neighbours (Linear, custom fields, system context): the same padding and the same line under it. */
.ticket-readings {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3) var(--space-4);
  font-size: var(--text-sm);
  border-bottom: 1px solid var(--color-line);
}

.ticket-readings__title {
  margin: 0;
  font-size: var(--text-md);
}

.ticket-readings__list {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.ticket-readings__item {
  display: grid;
  justify-items: start;
  min-width: 0;
}

.ticket-readings__article {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.ticket-readings__answer {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
