<script setup lang="ts">
import { computed } from 'vue';
import { NO_TOPIC } from '../../utils/article-list';
import type { ArticleSelection, ArticleView, TopicEntry, ViewCount } from '../../utils/article-list';
import TopicTree from '../topics/TopicTree.vue';

/**
 * The topics at the side of the list, each with how many articles it holds, in the same tree as «Formulario». Under the tree, which scrolls apart, the articles without topic and the
 * views of what waits. One line is the current one.
 */
const props = defineProps<{ total: number; topics: readonly TopicEntry[]; withoutTopic: number; views: readonly ViewCount[] }>();
const selection = defineModel<ArticleSelection>({ required: true });
const { t } = useI18n();

const offered = computed(() => props.topics.map(({ topic }) => topic));
const counts = computed(() => new Map([['', props.total], ...props.topics.map(({ topic, count }) => [topic.id, count] as const)]));
const counted = (count: number): string => t('dojo.articles.count', { count }, count);

interface Other {
  readonly name: string;
  readonly count: number;
  readonly topicId: string;
  readonly view: ArticleView | '';
}
const others = computed<Other[]>(() => [
  ...(props.withoutTopic > 0 ? [{ name: t('dojo.articles.noTopic'), count: props.withoutTopic, topicId: NO_TOPIC, view: '' } as const] : []),
  ...props.views.map(({ view, count }) => ({ name: t(`dojo.articles.views.${view}`), count, topicId: '', view })),
]);
const choose = (topicId: string, view: ArticleView | '' = ''): void => void (selection.value = { ...selection.value, topicId, view });
const isCurrent = ({ topicId, view }: Other): boolean => selection.value.topicId === topicId && selection.value.view === view;
</script>

<template>
  <TopicTree
    data-part="article-topic-nav"
    :title="t('dojo.articles.topicsNav')"
    :first="t('dojo.articles.all')"
    :topics="offered"
    :selected="selection.view === '' ? selection.topicId : selection.view"
    @select="(topicId) => choose(topicId)"
  >
    <template #line="{ topicId }">
      <span
        class="count"
        data-part="nav-count"
        aria-hidden="true"
      >{{ counts.get(topicId) }}</span>
      <span class="sr-only">{{ counted(counts.get(topicId) ?? 0) }}</span>
    </template>
    <template
      v-if="others.length > 0"
      #after
    >
      <ul class="others">
        <li
          v-for="other in others"
          :key="other.view || other.topicId"
        >
          <button
            type="button"
            class="others__item"
            data-part="nav-other"
            :aria-current="isCurrent(other) ? 'true' : undefined"
            @click="choose(other.topicId, other.view)"
          >
            <span
              class="others__name"
              data-part="topic-name"
            >{{ other.name }}</span>
            <span
              class="count"
              data-part="nav-count"
              aria-hidden="true"
            >{{ other.count }}</span>
            <span class="sr-only">{{ counted(other.count) }}</span>
          </button>
        </li>
      </ul>
    </template>
  </TopicTree>
</template>

<style scoped>
.count {
  flex: none;
  min-width: 3ch;
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
  text-align: end;
  color: var(--color-ink-muted);
}

/* Lines like those of the topics, with the place of their chevron before the name. */
.others {
  display: grid;
  flex: none;
  gap: var(--space-1);
  margin: 0;
  padding: var(--space-2) 0 0 var(--space-5);
  list-style: none;
  border-block-start: 1px solid var(--color-line);
}

.others__item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: var(--tap);
  padding: var(--space-1) var(--space-2);
  text-align: start;
  color: var(--color-ink);
  background: transparent;
  border: 0;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.others__item:hover {
  background: var(--color-surface-sunken);
}

.others__item[aria-current='true'] {
  background: var(--color-selected);
}

.others__name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.others__item[aria-current='true'] .others__name {
  font-weight: 700;
}
</style>
