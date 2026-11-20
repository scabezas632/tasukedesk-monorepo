<script setup lang="ts">
import { computed, useId } from 'vue';
import type { CustomFieldCatalog, Topic } from '@tasuke/sdk';
import { topicSummary } from '../../utils/form-rules';
import { topicRows } from '../../utils/topic-tree';

/**
 * ADR-0118 §9: the topic tree of the product, to choose the topic the «Formulario» page shows, each with how many fields it shows and requires. «Sin tema» comes first: it
 * is the form of a ticket opened without one, where every field has its default rule. Archived topics are left out: no new ticket takes them.
 */
const props = defineProps<{ catalog: CustomFieldCatalog; topics: readonly Topic[]; selected: string | null }>();
const emit = defineEmits<{ select: [topicId: string | null] }>();
const { t } = useI18n();
const headingId = useId();

const rows = computed(() => [
  { id: null, name: t('config.formFields.topics.none'), depth: 1, summary: topicSummary(props.catalog, props.topics, null) },
  ...topicRows(props.topics)
    .filter((row) => !row.topic.archived)
    .map((row) => ({ id: row.topic.id, name: row.topic.name, depth: row.depth, summary: topicSummary(props.catalog, props.topics, row.topic.id) })),
]);
</script>

<template>
  <nav
    class="topics"
    data-part="form-topics"
    :aria-labelledby="headingId"
  >
    <h2
      :id="headingId"
      class="topics__title"
    >
      {{ t('config.formFields.topics.title') }}
    </h2>
    <ul class="topics__list">
      <li
        v-for="row in rows"
        :key="row.id ?? 'none'"
      >
        <button
          type="button"
          class="topics__item"
          :class="`topics__item--depth-${row.depth}`"
          :aria-pressed="selected === row.id ? 'true' : 'false'"
          data-part="form-topic"
          :data-topic="row.id ?? ''"
          @click="emit('select', row.id)"
        >
          <span class="topics__name">{{ row.name }}</span>
          <span
            class="topics__summary"
            data-part="topic-summary"
          >{{ t('config.formFields.topics.summary', { visible: row.summary.visible, required: row.summary.required }) }}</span>
        </button>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
.topics {
  display: grid;
  gap: var(--space-2);
  align-content: start;
  padding: var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.topics__title {
  margin: 0;
  padding: 0 var(--space-2);
  font-size: var(--text-md);
}

.topics__list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

/* A topic is a row to press: the chosen one on the selected wash with a heavier name, a subtopic indented one step per level. */
.topics__item {
  display: grid;
  gap: 0;
  width: 100%;
  min-height: var(--tap);
  padding: var(--space-1) var(--space-2);
  text-align: start;
  color: var(--color-ink);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.topics__item:hover {
  background: var(--color-surface-sunken);
}

.topics__item[aria-pressed='true'] {
  background: var(--color-selected);
}

.topics__item[aria-pressed='true'] .topics__name {
  font-weight: 700;
}

.topics__item--depth-2 {
  padding-inline-start: var(--space-5);
}

.topics__item--depth-3 {
  padding-inline-start: var(--space-6);
}

.topics__name {
  font-size: var(--text-sm);
  font-weight: 600;
}

.topics__summary {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
