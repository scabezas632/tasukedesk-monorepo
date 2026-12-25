<script setup lang="ts">
import { computed } from 'vue';
import { NO_TOPIC } from '../../utils/article-list';
import type { ArticleSelection, ArticleView, TopicEntry, ViewCount } from '../../utils/article-list';

/** The topics at the side of the list, each with what it holds, and under a line the views of what waits. One is the current one. */
const props = defineProps<{ total: number; topics: readonly TopicEntry[]; withoutTopic: number; views: readonly ViewCount[] }>();
const selection = defineModel<ArticleSelection>({ required: true });
const { t } = useI18n();

interface Entry {
  readonly key: string;
  readonly name: string;
  readonly count: number;
  readonly depth: number;
  readonly topicId: string;
  readonly view: ArticleView | '';
}
const topicEntry = (topicId: string, name: string, count: number, depth = 1): Entry => ({ key: `topic-${topicId}`, name, count, depth, topicId, view: '' });
const topicsShown = computed(() => [
  topicEntry('', t('dojo.articles.all'), props.total),
  ...props.topics.map((topic) => topicEntry(topic.id, topic.name, topic.count, topic.depth)),
  ...(props.withoutTopic > 0 ? [topicEntry(NO_TOPIC, t('dojo.articles.noTopic'), props.withoutTopic)] : []),
]);
const viewsShown = computed(() => props.views.map(({ view, count }): Entry => ({ key: view, name: t(`dojo.articles.views.${view}`), count, depth: 1, topicId: '', view })));
const choose = ({ topicId, view }: Entry): void => void (selection.value = { ...selection.value, topicId, view });
const isCurrent = ({ topicId, view }: Entry): boolean => selection.value.topicId === topicId && selection.value.view === view;
</script>

<template>
  <nav
    class="topic-nav"
    :aria-label="t('dojo.articles.topicsNav')"
  >
    <ul
      v-for="(list, position) in [topicsShown, viewsShown].filter((entries) => entries.length > 0)"
      :key="position"
      class="topic-nav__list"
    >
      <li
        v-for="entry in list"
        :key="entry.key"
      >
        <button
          type="button"
          class="topic-nav__entry"
          :style="{ '--depth': entry.depth - 1 }"
          :aria-current="isCurrent(entry) ? 'true' : undefined"
          @click="choose(entry)"
        >
          <span
            class="topic-nav__name"
            data-part="nav-name"
          >{{ entry.name }}</span>
          <span
            class="topic-nav__count"
            data-part="nav-count"
          >{{ entry.count }}</span>
        </button>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
.topic-nav {
  padding: var(--space-2);
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.topic-nav__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.topic-nav__list + .topic-nav__list {
  margin-block-start: var(--space-2);
  padding-block-start: var(--space-2);
  border-top: 1px solid var(--color-line);
}

.topic-nav__entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  width: 100%;
  min-height: var(--tap);
  padding-inline: calc(var(--space-3) + var(--depth) * var(--space-4)) var(--space-3);
  text-align: start;
  background: transparent;
  border: 0;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.topic-nav__entry:hover {
  background: var(--color-surface-sunken);
}

.topic-nav__entry[aria-current='true'] {
  font-weight: 700;
  color: var(--color-action-text);
  background: var(--color-selected);
}

.topic-nav__name {
  min-width: 0;
  overflow-wrap: anywhere;
}

.topic-nav__count {
  flex: none;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
  font-variant-numeric: tabular-nums;
}
</style>
