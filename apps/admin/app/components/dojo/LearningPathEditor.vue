<script setup lang="ts">
import { computed } from 'vue';
import type { CourseListItem, LearningPath } from '@tasuke/sdk';
import { emptyLearningPathForm, learningPathForm, learningPathFormErrors, MAX_PATH_COURSES, pathInItsLanguage, sameLearningPathForm } from '../../utils/learning-paths';
import type { LearningPathActions, LearningPathForm } from '../../utils/learning-paths';
import { translationStateOf, wayWordsIn, withWayWords } from '../../utils/ways';
import type { WayKind } from './way-kind';
import CourseArticles from './CourseArticles.vue';
import CoursePreview from './CoursePreview.vue';
import CourseCertificateStep from './CourseCertificateStep.vue';
import WayEditor from './WayEditor.vue';

/**
 * ADR-0177 §3: a path of courses, over `WayEditor`: its courses in order and its certificate, apart from those of the courses. No articles, exam nor sections. `adding`: it opens ready to
 * choose a course.
 */
const props = defineProps<{
  path?: LearningPath | undefined;
  productId: string;
  productName: string;
  academyName: string | null;
  courses: readonly CourseListItem[];
  contacts?: boolean;
  context?: string;
  adding?: boolean;
  actions: LearningPathActions;
}>();
const emit = defineEmits<{ created: [id: string]; changed: [path: LearningPath]; dirty: [dirty: boolean]; outdated: [] }>();
const { t } = useI18n();

const kind: WayKind<LearningPathForm, LearningPath> = {
  one: 'path',
  many: 'paths',
  api: 'learning-paths',
  listField: 'courseIds',
  invalid: 'INVALID_LEARNING_PATH',
  empty: emptyLearningPathForm,
  formOf: learningPathForm,
  same: sameLearningPathForm,
  errors: learningPathFormErrors,
  wordsIn: wayWordsIn,
  withWords: withWayWords,
  inItsLanguage: pathInItsLanguage,
  translationState: translationStateOf,
  translationLeft: () => 'left',
  otherTranslated: () => false,
  invalidTranslation: () => 'dojo.path.translation.invalid',
  reason: (field, reason) => ({ key: `${field === 'courseIds' ? 'dojo.path.coursesReasons' : 'dojo.article.reasons'}.${reason}`, max: MAX_PATH_COURSES }),
  stale: (path) => path.courseIds.some((id) => props.courses.every((course) => course.id !== id)),
};

const titleOf = computed(() => new Map(props.courses.map((course) => [course.id, course.title])));
const seenOf = (courseIds: readonly string[]): CourseListItem[] => courseIds.flatMap((id) => props.courses.filter((course) => course.id === id && course.status === 'PUBLISHED'));
</script>

<template>
  <WayEditor
    :kind="kind"
    :item="path"
    :product-id="productId"
    :contacts="contacts"
    :context="context"
    :actions="actions"
    @created="emit('created', $event)"
    @changed="emit('changed', $event)"
    @dirty="emit('dirty', $event)"
    @outdated="emit('outdated')"
  >
    <template #way="{ form, patch, language, error, archived, save }">
      <CourseArticles
        of="path"
        :model-value="{ articleIds: form.courseIds, sections: [] }"
        :articles="courses"
        :product-name="productName"
        :language="language"
        :original="form.language"
        :error="error"
        :readonly="archived"
        :adding="adding"
        @update:model-value="patch({ courseIds: $event.articleIds })"
        @save="save"
      />
      <CourseCertificateStep
        of="path"
        :model-value="form.certificate"
        :academy-name="academyName"
        :disabled="archived"
        @update:model-value="patch({ certificate: $event })"
      />
    </template>
    <template #saved="{ item }">
      <ol>
        <li
          v-for="courseId in item.courseIds"
          :key="courseId"
        >
          {{ titleOf.get(courseId) ?? t('dojo.path.unknownCourse') }}
        </li>
      </ol>
    </template>
    <template #preview="{ form, words, language }">
      <CoursePreview
        of="path"
        :title="words.title"
        :description="words.description"
        :language="language"
        :articles="seenOf(form.courseIds)"
        :exam="false"
        :certificate="form.certificate && academyName !== null"
      />
    </template>
  </WayEditor>
</template>
