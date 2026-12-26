<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleIndicator, TicketTopicCount, Topic } from '@tasuke/sdk';
import { uncoveredTopics } from '../../utils/article-indicators';
import IndicatorCard from './IndicatorCard.vue';

/**
 * ADR-0170 §4, «Qué escribir»: the topics with the most tickets of a period that have no published article. `counts` are of the tickets the agent sees in their inbox. `read` is absent while
 * they are being read or cannot be, and the slot says which.
 */
const props = defineProps<{ read?: { readonly counts: readonly TicketTopicCount[]; readonly topics: readonly Topic[] } | undefined; articles: readonly ArticleIndicator[] }>();
const { t } = useI18n();

const tickets = ({ count, capped }: { count: number; capped: boolean }): string => (capped ? t('dojo.indicators.topics.capped', { count }) : t('dojo.indicators.topics.tickets', { count }, count));
const rows = computed(() => {
  if (props.read === undefined) return undefined;
  return uncoveredTopics(props.read.counts, props.read.topics, props.articles, Infinity).map((topic) => {
    const title = topic.path.join(t('common.pathSeparator'));
    const action = { label: t('dojo.indicators.topics.write'), name: t('dojo.indicators.topics.writeNamed', { topic: title }), to: `/dojo/articles/new?topic=${encodeURIComponent(topic.id)}`, icon: 'plus' as const };
    return { id: topic.id, title, detail: tickets(topic), action };
  });
});
const none = computed(() => t(props.read?.counts.some(({ topicId }) => topicId !== null) ? 'dojo.indicators.topics.covered' : 'dojo.indicators.topics.none'));
</script>

<template>
  <IndicatorCard
    icon="edit"
    tone="write"
    :title="t('dojo.indicators.topics.title')"
    :text="t('dojo.indicators.topics.text')"
    :none="none"
    :rows="rows"
    row-part="uncovered-topic"
    data-part="uncovered-topics"
  >
    <slot />
  </IndicatorCard>
</template>
