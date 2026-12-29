<script setup lang="ts">
import { computed } from 'vue';
import type { CourseListItem, LearningPathListItem } from '@tasuke/sdk';
import { listedSteps } from '../../utils/ways';
import type { WayStep } from '../../utils/ways';
import WayCard from './WayCard.vue';

/** One path of the list (`WayCard`): its steps are its courses and its certificate (ADR-0177 §3). */
const props = defineProps<{ path: LearningPathListItem; courses: readonly CourseListItem[] }>();
const { t, n } = useI18n();

const steps = computed<WayStep[]>(() => {
  const { courseIds, certificate } = props.path;
  if (courseIds.length === 0) return [];
  const ending: WayStep[] = certificate ? [{ key: 'certificate', mark: { icon: 'award' }, title: t('dojo.courses.certificate'), note: t('dojo.courses.certificateName'), ending: true }] : [];
  const { shown, more } = listedSteps(courseIds, ending.length);
  const walked: WayStep[] = shown.map((courseId, at) => {
    const course = props.courses.find((candidate) => candidate.id === courseId);
    return { key: courseId, mark: { number: n(at + 1) }, title: course?.title ?? t('dojo.path.unknownCourse'), unpublished: course?.status !== 'PUBLISHED' };
  });
  const rest: WayStep[] = more === 0 ? [] : [{ key: 'more', mark: { icon: 'more' }, title: t('dojo.paths.more', { count: n(more) }, more) }];
  return [...walked, ...rest, ...ending];
});
</script>

<template>
  <WayCard
    one="path"
    :to="`/dojo/paths/${path.id}`"
    :title="path.title"
    :status="path.status"
    :languages="path.languages"
    :finishers="path.finishers"
    :steps="steps"
    :add="{ part: 'path-add-course', label: t('dojo.paths.addCourse'), none: t('dojo.paths.noCourses') }"
  />
</template>
