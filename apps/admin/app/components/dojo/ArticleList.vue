<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleListItem, Topic } from '@tasuke/sdk';
import { ARTICLE_STATE_MARK, ARTICLE_STATES, shownArticles } from '../../utils/articles';
import type { ArticleFilters } from '../../utils/articles';
import { formatDateTime } from '../../utils/format';
import { topicPath, topicRows } from '../../utils/topic-tree';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';
import UiStateTag from '../ui/UiStateTag.vue';

/**
 * ADR-0170 §9: the articles of a product. Whoever writes sees them all, by state; whoever only reads gets the published ones from the API, so there is no state to choose. The filters are the
 * parent's, which keeps them while the agent goes into an article and back.
 */
const props = defineProps<{ articles: readonly ArticleListItem[]; topics: readonly Topic[]; productName: string; writes: boolean }>();
const filters = defineModel<ArticleFilters>('filters', { required: true });
const { t, locale } = useI18n();

const set = (change: Partial<ArticleFilters>): void => void (filters.value = { ...filters.value, ...change });
const shown = computed(() => shownArticles(props.articles, props.topics, filters.value));
const states = computed(() => ARTICLE_STATES.map((value) => ({ value, label: t(`dojo.articles.states.${value}`) })));
const topicOptions = computed(() => [{ value: '', label: t('dojo.articles.anyTopic') }, ...topicRows(props.topics).map((row) => ({ value: row.topic.id, label: row.path.join(t('common.pathSeparator')) }))]);
/** The language is said only where the product writes in more than one. */
const languages = computed(() => new Set(props.articles.map((article) => article.language)));
const topicNames = (article: ArticleListItem): string[] => article.topicIds.flatMap((id) => topicPath(props.topics, id)?.join(t('common.pathSeparator')) ?? []);
const edited = ({ updatedAt, updatedBy }: ArticleListItem): string => {
  const date = formatDateTime(updatedAt, locale.value);
  return updatedBy === null ? date : t('dojo.articles.updatedBy', { date, name: updatedBy.displayName });
};
</script>

<template>
  <div class="articles">
    <UiState
      v-if="articles.length === 0"
      kind="empty"
      :title="t('dojo.articles.empty.title')"
      :description="t(writes ? 'dojo.articles.empty.write' : 'dojo.articles.empty.text', { product: productName })"
    />
    <template v-else>
      <div class="articles__filters">
        <UiInput
          class="articles__search"
          type="search"
          :label="t('dojo.articles.search')"
          :model-value="filters.query"
          data-part="articles-search"
          @update:model-value="set({ query: $event })"
        />
        <UiSelect
          v-if="writes"
          :label="t('dojo.articles.state')"
          :model-value="filters.state"
          :options="states"
          data-part="articles-state"
          @update:model-value="set({ state: ARTICLE_STATES.find((state) => state === $event) ?? 'CURRENT' })"
        />
        <UiSelect
          v-if="topics.length > 0"
          class="articles__topic"
          :label="t('dojo.articles.topic')"
          :model-value="filters.topicId"
          :options="topicOptions"
          data-part="articles-topic"
          @update:model-value="set({ topicId: $event })"
        />
      </div>
      <UiState
        v-if="shown.length === 0"
        kind="empty"
        compact
        :title="t('dojo.articles.noMatch')"
      />
      <table
        v-else
        class="cfg-table"
        role="table"
        :aria-label="t('dojo.articles.table', { product: productName })"
      >
        <thead role="rowgroup">
          <tr role="row">
            <th
              scope="col"
              role="columnheader"
            >
              {{ t('dojo.articles.columns.article') }}
            </th>
            <th
              v-if="writes"
              scope="col"
              role="columnheader"
              class="cfg-table__narrow"
            >
              {{ t('dojo.articles.columns.state') }}
            </th>
            <th
              scope="col"
              role="columnheader"
            >
              {{ t('dojo.articles.columns.topics') }}
            </th>
            <th
              scope="col"
              role="columnheader"
              class="articles__when"
            >
              {{ t('dojo.articles.columns.updated') }}
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          <tr
            v-for="article in shown"
            :key="article.id"
            role="row"
            data-part="article"
          >
            <td
              role="cell"
              :data-label="t('dojo.articles.columns.article')"
            >
              <NuxtLink
                class="cfg-strong articles__title"
                data-part="article-title"
                :to="`/dojo/articles/${article.id}`"
              >
                {{ article.title }}
              </NuxtLink>
              <span
                v-if="article.status === 'PUBLISHED' && article.hasDraft"
                class="cfg-tag"
                data-part="article-pending"
              >{{ t('dojo.articles.pending') }}</span>
              <span
                v-if="languages.size > 1"
                class="articles__language"
                data-part="article-language"
              >{{ t(`dojo.articles.language.${article.language}`) }}</span>
            </td>
            <td
              v-if="writes"
              role="cell"
              :data-label="t('dojo.articles.columns.state')"
            >
              <UiStateTag
                :state="ARTICLE_STATE_MARK[article.status]"
                :label="t(`dojo.articles.status.${article.status}`)"
              />
            </td>
            <td
              role="cell"
              :data-label="t('dojo.articles.columns.topics')"
            >
              <ul
                v-if="topicNames(article).length > 0"
                class="articles__topics"
              >
                <li
                  v-for="name in topicNames(article)"
                  :key="name"
                >
                  {{ name }}
                </li>
              </ul>
              <span
                v-else
                class="cfg-muted"
              >{{ t('dojo.articles.noTopic') }}</span>
            </td>
            <td
              role="cell"
              :data-label="t('dojo.articles.columns.updated')"
            >
              {{ edited(article) }}
            </td>
          </tr>
        </tbody>
      </table>
    </template>
  </div>
</template>

<style scoped>
.articles {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.articles__filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3) var(--space-4);
  align-items: end;
}

.articles__search,
.articles__topic {
  flex: 1 1 14rem;
  min-width: 0;
  max-width: 24rem;
}

.articles__title {
  overflow-wrap: anywhere;
}

.articles__language {
  display: block;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.articles__when {
  width: 16rem;
}

.articles__topics {
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-wrap: anywhere;
}

@media (max-width: 47.99rem) {
  .articles__title {
    display: inline-flex;
    align-items: center;
    min-height: var(--tap);
  }

  .articles__search,
  .articles__topic {
    max-width: none;
  }
}
</style>
