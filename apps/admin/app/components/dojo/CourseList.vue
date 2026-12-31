<script setup lang="ts">
import type { ArticleListItem, CourseListItem } from '@tasuke/sdk';
import UiState from '../ui/UiState.vue';
import CourseCard from './CourseCard.vue';
import WayList from './WayList.vue';

/** ADR-0170 §5, §9: the courses of a product, each one read as the way it is walked (`WayList`). */
defineProps<{ courses: readonly CourseListItem[]; articles: readonly ArticleListItem[]; productName: string }>();
const query = defineModel<string>('query', { required: true });
const { t } = useI18n();
</script>

<template>
  <WayList
    v-model:query="query"
    :items="courses"
    many="courses"
  >
    <template #empty>
      <UiState
        kind="empty"
        pose="at-work"
        moment="firstUse"
        :title="t('dojo.courses.empty.title')"
        :description="t('dojo.courses.empty.text', { product: productName })"
      />
    </template>
    <template #card="{ item }">
      <CourseCard
        :course="item"
        :articles="articles"
      />
    </template>
  </WayList>
</template>
