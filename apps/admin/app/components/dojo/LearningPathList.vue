<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleListItem, LearningPathListItem } from '@tasuke/sdk';
import { pathsShown } from '../../utils/learning-paths';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';
import LearningPathCard from './LearningPathCard.vue';

/**
 * ADR-0170 §5, §9: the learning paths of a product, for whoever publishes in it, each one read as the way it is walked. The archived ones wait in a disclosure at the foot. The search is the
 * page's, in the row of its title (`query`).
 */
const props = defineProps<{ paths: readonly LearningPathListItem[]; articles: readonly ArticleListItem[]; productName: string }>();
const query = defineModel<string>('query', { required: true });
const { t, n } = useI18n();
const groups = computed(() => pathsShown(props.paths, query.value));
</script>

<template>
  <div class="paths">
    <UiState
      v-if="paths.length === 0"
      kind="empty"
      pose="at-work"
      :title="t('dojo.paths.empty.title')"
      :description="t('dojo.paths.empty.text', { product: productName })"
    />
    <div
      v-else-if="groups.current.length === 0 && groups.archived.length === 0"
      class="paths__none"
    >
      <UiState
        kind="empty"
        compact
        :title="t('dojo.paths.noMatch')"
      />
      <UiButton
        variant="secondary"
        data-part="paths-clear"
        @click="query = ''"
      >
        {{ t('dojo.paths.clear') }}
      </UiButton>
    </div>
    <template v-else>
      <LearningPathCard
        v-for="path in groups.current"
        :key="path.id"
        :path="path"
        :articles="articles"
      />
      <details
        v-if="groups.archived.length > 0"
        class="paths__archived"
        data-part="paths-archived"
      >
        <summary>{{ t('dojo.paths.archived') }} <span class="paths__count">{{ n(groups.archived.length) }}</span></summary>
        <div class="paths">
          <LearningPathCard
            v-for="path in groups.archived"
            :key="path.id"
            :path="path"
            :articles="articles"
          />
        </div>
      </details>
    </template>
  </div>
</template>

<style scoped>
.paths {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
}

.paths__none {
  display: grid;
  gap: var(--space-2);
  justify-items: center;
}

.paths__archived summary {
  min-height: var(--tap);
  padding-block: var(--space-3);
  font-weight: 700;
  cursor: pointer;
}

.paths__archived[open] summary {
  margin-block-end: var(--space-2);
}

.paths__count {
  font-weight: 500;
  color: var(--color-ink-muted);
}
</style>
