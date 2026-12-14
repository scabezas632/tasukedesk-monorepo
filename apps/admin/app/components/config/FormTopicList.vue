<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { CustomFieldCatalog, Topic } from '@tasuke/sdk';
import { topicSummary } from '../../utils/form-rules';
import { nameMatches, topicRows, topicsMatching } from '../../utils/topic-tree';

/**
 * ADR-0118 §9: the topic tree of the product, to choose the topic the «Formulario» page shows, each with how many fields it shows and requires. «Sin tema» comes first: it
 * is the form of a ticket opened without one, where every field has its default rule. Archived topics are left out: no new ticket takes them. With more than
 * `TOPIC_SEARCH_FROM` topics a search box filters them by name, ignoring accents and case, keeping the topics above a match (the widget's searchable select uses the same
 * threshold); the list scrolls inside its column, whose height the page bounds.
 */
const props = defineProps<{
  catalog: CustomFieldCatalog;
  topics: readonly Topic[];
  selected: string | null;
  /** ADR-0145 §4: the topics that require fields no automation asks for by e-mail, marked. */
  unasked?: ReadonlyMap<string, unknown>;
}>();
const emit = defineEmits<{ select: [topicId: string | null] }>();
const { t } = useI18n();
const headingId = useId();

const TOPIC_SEARCH_FROM = 11;
const query = ref('');

const active = computed(() => props.topics.filter((topic) => !topic.archived));
const searchable = computed(() => active.value.length >= TOPIC_SEARCH_FROM);
const none = computed(() => t('config.formFields.topics.none'));

const rows = computed(() => {
  const kept = searchable.value ? topicsMatching(active.value, query.value) : null;
  const noneKept = kept === null || nameMatches(none.value, query.value);
  return [
    ...(noneKept ? [{ id: null, name: none.value, depth: 1, summary: topicSummary(props.catalog, props.topics, null) }] : []),
    ...topicRows(props.topics)
      .filter((row) => !row.topic.archived && (kept === null || kept.has(row.topic.id)))
      .map((row) => ({ id: row.topic.id, name: row.topic.name, depth: row.depth, summary: topicSummary(props.catalog, props.topics, row.topic.id) })),
  ];
});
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
    <input
      v-if="searchable"
      v-model="query"
      type="search"
      class="topics__search"
      data-part="topic-search"
      autocomplete="off"
      :aria-label="t('config.formFields.topics.search')"
      :placeholder="t('config.formFields.topics.search')"
    >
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
          <span
            v-if="row.id !== null && unasked?.has(row.id)"
            class="topics__summary"
            data-part="topic-unasked"
          >{{ t('config.formFields.email.topic') }}</span>
        </button>
      </li>
      <li
        v-if="rows.length === 0"
        class="topics__empty"
        data-part="no-topic-match"
      >
        {{ t('config.formFields.topics.noMatch', { query: query.trim() }) }}
      </li>
    </ul>
  </nav>
</template>

<style scoped>
/* A column: the title and the search stay put while the list scrolls when the page bounds the column's height (FormPanel, on a wide page). */
.topics {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-height: 0;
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

.topics__search {
  min-height: var(--tap);
  padding: 0 var(--space-3);
  font: inherit;
  color: var(--color-ink);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.topics__list {
  display: grid;
  flex: 1 1 auto;
  align-content: start;
  min-height: 0;
  overflow-y: auto;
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

.topics__empty {
  padding: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
