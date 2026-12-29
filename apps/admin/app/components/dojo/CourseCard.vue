<script setup lang="ts">
import { computed } from 'vue';
import type { ArticleListItem, CourseListItem } from '@tasuke/sdk';
import { listedSteps } from '../../utils/ways';
import type { WayStep } from '../../utils/ways';
import WayCard from './WayCard.vue';

/** One course of the list (`WayCard`): its steps are its articles, its exam and its certificate. */
const props = defineProps<{ course: CourseListItem; articles: readonly ArticleListItem[] }>();
const { t, n } = useI18n();

const steps = computed<WayStep[]>(() => {
  const { articleIds, exam, certificate } = props.course;
  // A course without articles says so and leads to add one, whatever else it has.
  if (articleIds.length === 0) return [];
  const ending: WayStep[] = [
    ...(exam === null ? [] : [{ key: 'exam', mark: { icon: 'edit' } as const, title: t('dojo.courses.exam'), note: t('dojo.courses.questions', { count: n(exam.questionCount) }, exam.questionCount), ending: true }]),
    ...(certificate ? [{ key: 'certificate', mark: { icon: 'award' } as const, title: t('dojo.courses.certificate'), note: t('dojo.courses.certificateName'), ending: true }] : []),
  ];
  const { shown, more } = listedSteps(articleIds, ending.length);
  const walked: WayStep[] = shown.map((articleId, at) => {
    const article = props.articles.find((candidate) => candidate.id === articleId);
    return { key: articleId, mark: { number: n(at + 1) }, title: article?.title ?? t('dojo.course.unknownArticle'), unpublished: article?.status !== 'PUBLISHED' };
  });
  const rest: WayStep[] = more === 0 ? [] : [{ key: 'more', mark: { icon: 'more' }, title: t('dojo.courses.more', { count: n(more) }, more) }];
  return [...walked, ...rest, ...ending];
});
</script>

<template>
  <WayCard
    one="course"
    :to="`/dojo/courses/${course.id}`"
    :title="course.title"
    :status="course.status"
    :languages="course.languages"
    :finishers="course.finishers"
    :steps="steps"
    :add="{ part: 'course-add-article', label: t('dojo.courses.addArticle'), none: t('dojo.courses.noArticles') }"
  />
</template>
