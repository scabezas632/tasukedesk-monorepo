<script setup lang="ts">
import { computed } from 'vue';
import type { CustomFieldCatalog, Topic } from '@tasuke/sdk';
import { ownRuleCount, topicSummary } from '../../utils/form-rules';
import TopicTree from '../topics/TopicTree.vue';

/**
 * ADR-0152 §6 (ADR-0118 §9): the topic tree of the product, to choose the topic the «Formulario» page shows. Each line says how many fields the topic shows and requires, with a dot for
 * the topics that fix rules of their own. «Formulario base» (a ticket without a topic, where every field has its default rule) comes first, apart. Archived topics are left out: no new
 * ticket takes them.
 */
const props = defineProps<{
  catalog: CustomFieldCatalog;
  topics: readonly Topic[];
  selected: string | null;
}>();
const emit = defineEmits<{ select: [topicId: string | null] }>();
const { t } = useI18n();

const active = computed(() => props.topics.filter((topic) => !topic.archived));
/** The first line of the tree is the base form, which has no topic. */
const idOf = (topicId: string): string | null => (topicId === '' ? null : topicId);
const own = (topicId: string): number => ownRuleCount(props.catalog, topicId);
const summary = (topicId: string) => topicSummary(props.catalog, props.topics, idOf(topicId));
</script>

<template>
  <TopicTree
    data-part="form-topics"
    :title="t('config.formFields.topics.title')"
    :first="t('config.formFields.topics.none')"
    :topics="active"
    :selected="selected ?? ''"
    @select="(topicId) => emit('select', idOf(topicId))"
  >
    <template #line="{ topicId }">
      <template v-if="own(topicId) > 0">
        <span
          class="own"
          aria-hidden="true"
        />
        <span
          class="sr-only"
          data-part="topic-own"
        >{{ t('config.formFields.topics.ownRules', { count: own(topicId) }, own(topicId)) }}</span>
      </template>
      <span
        class="counts"
        data-part="topic-counts"
        aria-hidden="true"
      >{{ summary(topicId).visible }} / {{ summary(topicId).required }}</span>
      <span
        class="sr-only"
        data-part="topic-summary"
      >{{ t('config.formFields.topics.summary', { ...summary(topicId) }) }}</span>
    </template>
    <template #heads>
      <span>{{ t('config.formFields.topics.list') }}</span>
      <span data-part="topic-counts-legend">{{ t('config.formFields.topics.countsLegend') }}</span>
    </template>
    <template #after>
      <p
        class="legend"
        data-part="topic-own-legend"
      >
        <span
          class="own"
          aria-hidden="true"
        />
        {{ t('config.formFields.topics.ownLegend') }}
      </p>
    </template>
  </TopicTree>
</template>

<style scoped>
.counts {
  flex: none;
  min-width: 3ch;
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  text-align: end;
  color: var(--color-ink-muted);
}

/* The dot of a topic with rules of its own, and the same dot in the legend. */
.own {
  display: inline-block;
  flex: none;
  width: 7px;
  height: 7px;
  background: var(--color-action);
  border-radius: 50%;
}

.legend {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-2) 0 0;
  padding: var(--space-2) var(--space-2) 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
  border-block-start: 1px solid var(--color-line);
}
</style>
