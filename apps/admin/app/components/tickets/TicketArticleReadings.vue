<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { TicketArticleReading } from '@tasuke/sdk';
import { formatRecentDateTime } from '../../utils/format';
import UiIcon from '../ui/UiIcon.vue';

/**
 * ADR-0170 §4: the articles the customer opened in the day before the ticket, so the agent does not send them back to what they already read: one closed line that says how many, and how
 * many did not solve their request; open, each one with its answer (in the widget, whether it solved it; in the academy, where nobody is asked that, whether it helped) and when. An article
 * opens in another tab: leaving the ticket would drop the reply being written. One that is not published any more has no link, because it opens only for who writes in Dojo.
 */
const props = defineProps<{ items: readonly TicketArticleReading[]; now: number }>();
const { t, locale } = useI18n();
const headingId = useId();
const listId = useId();

const open = ref(false);
watch(
  () => props.items,
  () => (open.value = false),
);
const unsolved = computed(() => props.items.filter((item) => item.resolved === false).length);

const answer = ({ place, resolved, published }: TicketArticleReading): string => {
  const words = t(`tickets.detail.articleReadings.${place === 'ACADEMY' ? 'academy' : 'answer'}.${resolved === null ? 'none' : resolved ? 'yes' : 'no'}`);
  return published ? words : t('tickets.detail.articleReadings.unpublished', { answer: words });
};
const mark = ({ resolved }: TicketArticleReading) =>
  resolved === null ? ({ icon: 'minus', tone: 'none' } as const) : resolved ? ({ icon: 'check', tone: 'success' } as const) : ({ icon: 'triangle-alert', tone: 'warning' } as const);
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
      class="ticket-readings__heading"
    >
      <button
        type="button"
        class="ticket-readings__toggle"
        :aria-expanded="open ? 'true' : 'false'"
        :aria-controls="listId"
        @click="open = !open"
      >
        <UiIcon
          class="ticket-readings__book"
          name="book"
        />
        <span class="ticket-readings__summary">
          <span class="ticket-readings__title">{{ t('tickets.detail.articleReadings.summary', items.length) }}</span>
          <span
            v-if="unsolved > 0"
            class="ticket-readings__mark"
          >
            <UiIcon
              class="ticket-readings__icon ticket-readings__icon--warning"
              name="triangle-alert"
              :size="16"
            />
            {{ t('tickets.detail.articleReadings.unsolved', unsolved) }}
          </span>
        </span>
        <UiIcon
          class="ticket-readings__book"
          :name="open ? 'chevron-up' : 'chevron-down'"
          :size="18"
        />
      </button>
    </h3>
    <ul
      v-show="open"
      :id="listId"
      class="ticket-readings__list"
    >
      <li
        v-for="item in items"
        :key="item.articleId"
        class="ticket-readings__item"
        data-part="article-reading"
      >
        <span class="ticket-readings__what">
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
          <span class="ticket-readings__mark">
            <UiIcon
              class="ticket-readings__icon"
              :class="`ticket-readings__icon--${mark(item).tone}`"
              :name="mark(item).icon"
              :size="16"
            />
            <span data-part="article-reading-answer">{{ answer(item) }}</span>
          </span>
        </span>
        <span
          class="ticket-readings__when"
          data-part="article-reading-when"
        >{{ formatRecentDateTime(item.readAt, now, locale) }}</span>
      </li>
    </ul>
  </section>
</template>

<style scoped>
/* A section of the ticket pane like its neighbours (Linear, custom fields, system context): the same line under it, and the whole line is its button. */
.ticket-readings {
  min-width: 0;
  font-size: var(--text-sm);
  border-bottom: 1px solid var(--color-line);
}

.ticket-readings__heading {
  margin: 0;
  font-size: var(--text-md);
}

.ticket-readings__toggle {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  min-height: var(--tap);
  padding: var(--space-3) var(--space-4);
  font-family: var(--font-ui);
  font-size: var(--text-sm);
  font-weight: 400;
  line-height: var(--leading-tight);
  color: var(--color-ink);
  text-align: start;
  background: transparent;
  border: 0;
  cursor: pointer;
}

.ticket-readings__book {
  color: var(--color-ink-muted);
}

.ticket-readings__summary {
  display: grid;
  flex: 1;
  min-width: 0;
}

.ticket-readings__title {
  font-weight: 700;
}

.ticket-readings__mark {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  font-size: var(--text-sm);
  font-weight: 400;
}

.ticket-readings__icon--warning {
  color: var(--color-warning-line);
}

.ticket-readings__icon--success {
  color: var(--color-success-line);
}

.ticket-readings__icon--none {
  color: var(--color-ink-muted);
}

.ticket-readings__list {
  margin: 0;
  padding: 0 var(--space-4);
  list-style: none;
}

/* The title's link covers its whole row, so the target is as tall as the row. */
.ticket-readings__item {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--tap);
  padding: var(--space-2) 0;
  border-top: 1px solid var(--color-line);
}

.ticket-readings__what {
  display: grid;
  flex: 1;
  justify-items: start;
  min-width: 0;
}

.ticket-readings__article {
  font-weight: 700;
  overflow-wrap: anywhere;
}

a.ticket-readings__article::after {
  position: absolute;
  inset: 0;
  content: '';
}

.ticket-readings__when {
  flex: none;
  color: var(--color-ink-muted);
}
</style>
