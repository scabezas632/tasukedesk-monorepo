<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleIndicator, TicketTopicCount, Topic } from '@tasuke/sdk';
import { uncoveredTopics } from '../../utils/article-indicators';

/** ADR-0170 §4: what to write next, the topics with the most tickets of a period that have no published article. `counts` are of the tickets the agent sees in their inbox. */
const props = defineProps<{ counts: readonly TicketTopicCount[]; topics: readonly Topic[]; articles: readonly ArticleIndicator[] }>();
const { t } = useI18n();

const uncovered = computed(() => uncoveredTopics(props.counts, props.topics, props.articles));
const tickets = ({ count, capped }: { count: number; capped: boolean }): string => (capped ? t('dojo.indicators.topics.capped', { count }) : t('dojo.indicators.topics.tickets', { count }, count));
</script>

<template>
  <p
    v-if="uncovered.length === 0"
    class="uncovered__none"
  >
    {{ t(counts.some(({ topicId }) => topicId !== null) ? 'dojo.indicators.topics.covered' : 'dojo.indicators.topics.none') }}
  </p>
  <ol
    v-else
    class="uncovered"
  >
    <li
      v-for="topic in uncovered"
      :key="topic.id"
      data-part="uncovered-topic"
    >
      <span>{{ topic.path.join(t('common.pathSeparator')) }}</span>
      <span class="uncovered__count">{{ tickets(topic) }}</span>
    </li>
  </ol>
</template>

<style scoped>
.uncovered {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.uncovered li {
  display: flex;
  justify-content: space-between;
  gap: var(--space-3);
  padding-bottom: var(--space-2);
  border-bottom: 1px solid var(--color-line);
}
.uncovered li:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}
.uncovered__count {
  flex: none;
  font-variant-numeric: tabular-nums;
  color: var(--color-ink-muted);
}
.uncovered__none {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
