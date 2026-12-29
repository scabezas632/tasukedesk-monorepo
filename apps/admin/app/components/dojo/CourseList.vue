<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleListItem, CourseListItem } from '@tasuke/sdk';
import { coursesShown } from '../../utils/courses';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';
import CourseCard from './CourseCard.vue';

/**
 * ADR-0170 §5, §9: the courses of a product, for whoever publishes in it, each one read as the way it is walked. The archived ones wait in a disclosure at the foot. The search is the
 * page's, in the row of its title (`query`).
 */
const props = defineProps<{ courses: readonly CourseListItem[]; articles: readonly ArticleListItem[]; productName: string }>();
const query = defineModel<string>('query', { required: true });
const { t, n } = useI18n();
const groups = computed(() => coursesShown(props.courses, query.value));
</script>

<template>
  <div class="courses">
    <UiState
      v-if="courses.length === 0"
      kind="empty"
      pose="at-work"
      :title="t('dojo.courses.empty.title')"
      :description="t('dojo.courses.empty.text', { product: productName })"
    />
    <div
      v-else-if="groups.current.length === 0 && groups.archived.length === 0"
      class="courses__none"
    >
      <UiState
        kind="empty"
        compact
        :title="t('dojo.courses.noMatch')"
      />
      <UiButton
        variant="secondary"
        data-part="courses-clear"
        @click="query = ''"
      >
        {{ t('dojo.courses.clear') }}
      </UiButton>
    </div>
    <template v-else>
      <CourseCard
        v-for="course in groups.current"
        :key="course.id"
        :course="course"
        :articles="articles"
      />
      <details
        v-if="groups.archived.length > 0"
        class="courses__archived"
        data-part="courses-archived"
      >
        <summary>{{ t('dojo.courses.archived') }} <span class="courses__count">{{ n(groups.archived.length) }}</span></summary>
        <div class="courses">
          <CourseCard
            v-for="course in groups.archived"
            :key="course.id"
            :course="course"
            :articles="articles"
          />
        </div>
      </details>
    </template>
  </div>
</template>

<style scoped>
.courses {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
}

.courses__none {
  display: grid;
  gap: var(--space-2);
  justify-items: center;
}

.courses__archived summary {
  min-height: var(--tap);
  padding-block: var(--space-3);
  font-weight: 700;
  cursor: pointer;
}

.courses__archived[open] summary {
  margin-block-end: var(--space-2);
}

.courses__count {
  font-weight: 500;
  color: var(--color-ink-muted);
}
</style>
