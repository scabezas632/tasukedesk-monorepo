<script setup lang="ts">
import type { CourseListItem, LearningPathListItem } from '@tasuke/sdk';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';
import LearningPathCard from './LearningPathCard.vue';
import WayList from './WayList.vue';

/**
 * ADR-0177 §3: the paths of a product, each with its courses as steps (`WayList`). While there is none, it says what a path is for and offers the first one (`add`), or, without a course to
 * put in it, that courses come first.
 */
const props = defineProps<{ paths: readonly LearningPathListItem[]; courses: readonly CourseListItem[]; productName: string }>();
const emit = defineEmits<{ add: [] }>();
const query = defineModel<string>('query', { required: true });
const { t } = useI18n();
const hasCourses = (): boolean => props.courses.some(({ status }) => status !== 'ARCHIVED');
</script>

<template>
  <WayList
    v-model:query="query"
    :items="paths"
    many="paths"
  >
    <template #empty>
      <UiState
        kind="empty"
        pose="at-work"
        moment="firstUse"
        :title="t('dojo.paths.empty.title')"
        :description="t(`dojo.paths.empty.${hasCourses() ? 'text' : 'noCourses'}`, { product: productName })"
      >
        <template #actions>
          <UiButton
            v-if="hasCourses()"
            data-part="paths-first"
            @click="emit('add')"
          >
            {{ t('dojo.paths.add') }}
          </UiButton>
          <NuxtLink
            v-else
            data-part="paths-to-courses"
            to="/dojo/courses"
          >
            {{ t('dojo.paths.empty.toCourses') }}
          </NuxtLink>
        </template>
      </UiState>
    </template>
    <template #card="{ item }">
      <LearningPathCard
        :path="item"
        :courses="courses"
      />
    </template>
  </WayList>
</template>
