<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleListItem, TicketTopicCount, Topic } from '@tasuke/sdk';
import { useNow } from '../../composables/useNow';
import { articleGroups, articleTodos, articleViews, askedBranches, EVERY_ARTICLE, FOUND, NO_TOPIC, topicEntries, topicTickets, withoutTopicCount } from '../../utils/article-list';
import type { ArticleGroup as Group, ArticleSelection } from '../../utils/article-list';
import { uncoveredTopics } from '../../utils/article-indicators';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiState from '../ui/UiState.vue';
import ArticleEmpty from './ArticleEmpty.vue';
import ArticleGroup from './ArticleGroup.vue';
import ArticleRow from './ArticleRow.vue';
import ArticleSearch from './ArticleSearch.vue';
import ArticleTodo from './ArticleTodo.vue';
import ArticleTopicNav from './ArticleTopicNav.vue';

/**
 * ADR-0170 §3, §9: the articles of a product. It opens with what there is to do, and lists them grouped by topic, so that a topic without articles is seen. At a desk the topics are at the
 * side and the search in the row of the title; a phone has the search here, and groups that open and close, with the views after the topics. A search shows each article once, with all its
 * topics. `counts` are the tickets of each topic that the agent may know of. What the agent chose is the parent's, which keeps it while they go into an article and back.
 */
const props = defineProps<{ articles: readonly ArticleListItem[]; topics: readonly Topic[]; productName: string; writes: boolean; edits?: boolean; phone: boolean; counts: readonly TicketTopicCount[]; agentId?: string | undefined }>();
const selection = defineModel<ArticleSelection>('selection', { required: true });
const { t } = useI18n();
const now = useNow();

const join = (names: readonly string[]): string => names.join(t('common.pathSeparator'));
const gaps = computed(() => uncoveredTopics(props.counts, props.topics, props.articles.filter(({ status }) => status === 'PUBLISHED')));
const todos = computed(() => (props.writes ? articleTodos(props.articles, { agentId: props.agentId, edits: props.edits === true, gaps: askedBranches(gaps.value, props.topics), now: now.value }) : []));
const views = computed(() => articleViews(props.articles, { writes: props.writes, edits: props.edits === true }));
const groups = computed(() => articleGroups(props.articles, props.topics, selection.value));
const searching = computed(() => selection.value.query.trim() !== '');
const chosen = computed(() => selection.value.topicId !== '' || selection.value.view !== '');
/** The language is said only where the product writes in more than one. */
const languages = computed(() => new Set(props.articles.map((article) => article.language)).size > 1);

interface Shown extends Group {
  readonly title: string;
  readonly starts: boolean;
  /** Its head says no topic, so its rows say all those of their article. */
  readonly found: boolean;
}
const FIXED_TITLES: Readonly<Record<string, string>> = { [FOUND]: 'dojo.articles.results', [NO_TOPIC]: 'dojo.articles.noTopic' };
function titleOf({ id, path }: Group): string {
  const fixed = FIXED_TITLES[id];
  return fixed === undefined ? join(path) : t(fixed);
}
const shown = computed<Shown[]>(() => {
  const byTopic = groups.value.map((group, index) => ({ ...group, title: titleOf(group), starts: searching.value || chosen.value || index < 2, found: group.id === FOUND }));
  if (!props.phone || chosen.value) return byTopic;
  // A phone has no side list: what it offers there comes after the topics, closed. While looking for something only the archived ones do, since the rest is already found.
  const offered = views.value.filter(({ view }) => !searching.value || view === 'archived');
  const extra = offered.flatMap(({ view }) => {
    const all = articleGroups(props.articles, props.topics, { ...selection.value, view }).flatMap((group) => group.items);
    const items = [...new Map(all.map((item) => [item.article.id, searching.value ? item : { article: item.article, below: [] }] as const)).values()];
    return items.length === 0 ? [] : [{ id: `view-${view}`, path: [], items, title: t(`dojo.articles.views.${view}`), starts: searching.value, found: searching.value }];
  });
  return [...byTopic, ...extra];
});

function ticketsOf(topicId: string): string {
  const { count, capped } = topicTickets(props.counts, props.topics, topicId);
  if (count === 0) return t('dojo.articles.emptyTopic');
  const tickets = capped ? t('dojo.indicators.topics.capped', { count }) : t('dojo.indicators.topics.tickets', { count }, count);
  return t('dojo.articles.emptyTopicTickets', { tickets });
}
</script>

<template>
  <ArticleEmpty
    v-if="articles.length === 0"
    :product-name="productName"
    :writes="writes"
    :phone="phone"
    :gaps="gaps"
  />
  <div
    v-else
    class="articles"
  >
    <ArticleTodo
      v-if="todos.length > 0"
      :todos="todos"
      :phone="phone"
      :publishes="edits === true"
    />
    <ArticleSearch
      v-if="phone"
      :model-value="selection.query"
      @update:model-value="selection = { ...selection, query: $event }"
    />
    <UiButton
      v-if="phone && chosen"
      class="articles__all"
      variant="quiet"
      data-part="articles-all"
      @click="selection = { ...EVERY_ARTICLE, query: selection.query }"
    >
      {{ t('dojo.articles.all') }}
    </UiButton>
    <div
      class="articles__body"
      :class="{ 'articles__body--aside': !phone }"
    >
      <ArticleTopicNav
        v-if="!phone"
        v-model="selection"
        class="articles__topics"
        :total="articles.filter(({ status }) => status !== 'ARCHIVED').length"
        :topics="topicEntries(articles, topics)"
        :without-topic="withoutTopicCount(articles, topics)"
        :views="views"
      />
      <UiState
        v-if="shown.length === 0"
        kind="empty"
        compact
        :title="t('dojo.articles.noMatch')"
      />
      <div
        v-else
        class="articles__groups"
      >
        <ArticleGroup
          v-for="group in shown"
          :key="group.id"
          :title="group.title"
          :count="group.items.length"
          :collapsible="phone"
          :starts="group.starts"
        >
          <ul
            v-if="group.items.length > 0"
            class="articles__rows"
          >
            <ArticleRow
              v-for="item in group.items"
              :key="item.article.id"
              :item="item"
              :topic="group.path"
              :found="group.found"
              :writes="writes"
              :languages="languages"
              :now="now"
            />
          </ul>
          <div
            v-else
            class="articles__none"
          >
            <p>{{ ticketsOf(group.id) }}</p>
            <NuxtLink
              v-if="writes"
              class="articles__write"
              :to="`/dojo/articles/new?topic=${encodeURIComponent(group.id)}`"
            >
              <UiIcon
                name="plus"
                :size="18"
              />
              {{ t('dojo.articles.writeFirst') }}
            </NuxtLink>
          </div>
        </ArticleGroup>
      </div>
    </div>
  </div>
</template>

<style scoped>
.articles {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.articles__all {
  justify-self: start;
}

.articles__body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-5);
  align-items: start;
}

.articles__body--aside {
  grid-template-columns: 15rem minmax(0, 1fr);
}

/* At a desk the topics stay in view beside the articles, bounded to the window, and their tree scrolls on its own. Not where the bar of a tablet would cover them, nor in a short window. */
@media (min-width: 64rem) and (min-height: 40rem) {
  .articles__topics {
    position: sticky;
    top: var(--space-4);
    max-height: calc(100dvh - 2 * var(--space-4));
  }
}

.articles__groups {
  overflow: hidden;
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.articles__rows {
  margin: 0;
  padding: 0;
  list-style: none;
}

.articles__none {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
  padding: var(--space-2) var(--space-4);
  border-top: 1px solid var(--color-line);
}

.articles__none p {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.articles__write {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-height: var(--tap);
  font-weight: 700;
  text-decoration: none;
}
</style>
