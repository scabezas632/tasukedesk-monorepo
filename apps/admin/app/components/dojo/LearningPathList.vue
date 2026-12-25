<script setup lang="ts">
import { computed } from 'vue';
import type { LearningPathListItem } from '@tasuke/sdk';
import { ARTICLE_STATE_MARK } from '../../utils/articles';
import { formatDateTime } from '../../utils/format';
import { PATH_STATES, shownPaths } from '../../utils/learning-paths';
import type { LearningPathFilters } from '../../utils/learning-paths';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';
import UiStateTag from '../ui/UiStateTag.vue';

/** ADR-0170 §5, §9: the learning paths of a product, for whoever publishes in it. The filters are the parent's, which keeps them while the agent goes into a path and back. */
const props = defineProps<{ paths: readonly LearningPathListItem[]; productName: string }>();
const filters = defineModel<LearningPathFilters>('filters', { required: true });
const { t, n, locale } = useI18n();

const set = (change: Partial<LearningPathFilters>): void => void (filters.value = { ...filters.value, ...change });
const shown = computed(() => shownPaths(props.paths, filters.value));
const states = computed(() => PATH_STATES.map((value) => ({ value, label: t(`dojo.paths.states.${value}`) })));
const edited = ({ updatedAt, updatedBy }: LearningPathListItem): string => {
  const date = formatDateTime(updatedAt, locale.value);
  return updatedBy === null ? date : t('dojo.articles.updatedBy', { date, name: updatedBy.displayName });
};
const COLUMNS = ['path', 'state', 'articles', 'finishers', 'updated'] as const;
</script>

<template>
  <div class="paths">
    <UiState
      v-if="paths.length === 0"
      kind="empty"
      :title="t('dojo.paths.empty.title')"
      :description="t('dojo.paths.empty.text', { product: productName })"
    />
    <template v-else>
      <div class="paths__filters">
        <UiInput
          class="paths__search"
          type="search"
          :label="t('dojo.paths.search')"
          :model-value="filters.query"
          data-part="paths-search"
          @update:model-value="set({ query: $event })"
        />
        <UiSelect
          :label="t('dojo.paths.state')"
          :model-value="filters.state"
          :options="states"
          data-part="paths-state"
          @update:model-value="set({ state: PATH_STATES.find((state) => state === $event) ?? 'CURRENT' })"
        />
      </div>
      <UiState
        v-if="shown.length === 0"
        kind="empty"
        compact
        :title="t('dojo.paths.noMatch')"
      />
      <table
        v-else
        class="cfg-table"
        role="table"
        :aria-label="t('dojo.paths.table', { product: productName })"
      >
        <thead role="rowgroup">
          <tr role="row">
            <th
              v-for="column in COLUMNS"
              :key="column"
              scope="col"
              role="columnheader"
              :class="{ 'cfg-table__narrow': column === 'state' || column === 'articles', paths__done: column === 'finishers', paths__when: column === 'updated' }"
            >
              {{ t(`dojo.paths.columns.${column}`) }}
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          <tr
            v-for="path in shown"
            :key="path.id"
            role="row"
            data-part="path"
          >
            <td
              role="cell"
              :data-label="t('dojo.paths.columns.path')"
            >
              <NuxtLink
                class="cfg-strong paths__title"
                data-part="path-title"
                :to="`/dojo/paths/${path.id}`"
              >
                {{ path.title }}
              </NuxtLink>
            </td>
            <td
              role="cell"
              :data-label="t('dojo.paths.columns.state')"
            >
              <UiStateTag
                :state="ARTICLE_STATE_MARK[path.status]"
                :label="t(`dojo.paths.status.${path.status}`)"
              />
            </td>
            <td
              role="cell"
              :data-label="t('dojo.paths.columns.articles')"
            >
              {{ n(path.articleIds.length) }}
            </td>
            <td
              role="cell"
              :data-label="t('dojo.paths.columns.finishers')"
            >
              {{ n(path.finishers) }}
            </td>
            <td
              role="cell"
              :data-label="t('dojo.paths.columns.updated')"
            >
              {{ edited(path) }}
            </td>
          </tr>
        </tbody>
      </table>
    </template>
  </div>
</template>

<style scoped>
.paths {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.paths__filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3) var(--space-4);
  align-items: end;
}

.paths__search {
  flex: 1 1 14rem;
  min-width: 0;
  max-width: 24rem;
}

.paths__title {
  overflow-wrap: anywhere;
}

.paths__done {
  width: 10rem;
}

.paths__when {
  width: 14rem;
}

@media (max-width: 47.99rem) {
  .paths__title {
    display: inline-flex;
    align-items: center;
    min-height: var(--tap);
  }

  .paths__search {
    max-width: none;
  }
}
</style>
