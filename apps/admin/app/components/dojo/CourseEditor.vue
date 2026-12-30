<script setup lang="ts">
import { computed, shallowRef } from 'vue';
import type { ArticleListItem, Course, Topic } from '@tasuke/sdk';
import { useDojoExam } from '../../composables/useDojoExam';
import { sectionTitleIn } from '../../utils/course-sections';
import { emptyCourseForm, inItsLanguage, MAX_COURSE_ARTICLES, MAX_COURSE_SECTIONS, courseForm, courseFormErrors, courseImageText, courseTranslationState, courseWordsIn, sameCourseForm, withCourseWords } from '../../utils/courses';
import type { CourseActions, CourseForm } from '../../utils/courses';
import type { WayKind } from './way-kind';
import CourseArticles from './CourseArticles.vue';
import CourseImageField from './CourseImageField.vue';
import CoursePicture from './CoursePicture.vue';
import CoursePreview from './CoursePreview.vue';
import CourseCertificateStep from './CourseCertificateStep.vue';
import CourseExamStep from './CourseExamStep.vue';
import WayEditor from './WayEditor.vue';

/**
 * ADR-0170 §5, §9: a course, over `WayEditor`: its articles, divided or not into sections (ADR-0177 §2), its exam and its certificate. Its title, its description and who it is for (ADR-0178 §2) are said once in each
 * language, over the same articles (ADR-0172 §5), and its image (ADR-0182 §2) is one for all of them. `adding`: it opens ready to choose an article.
 */
const props = defineProps<{
  course?: Course | undefined;
  productId: string;
  productName: string;
  academyName: string | null;
  articles: readonly ArticleListItem[];
  topics?: readonly Topic[];
  contacts?: boolean;
  context?: string;
  adding?: boolean;
  actions: CourseActions;
}>();
const emit = defineEmits<{ created: [id: string]; changed: [course: Course]; dirty: [dirty: boolean]; outdated: [] }>();
const { t } = useI18n();

const current = shallowRef<Course | undefined>(props.course);
const exam = useDojoExam(() => 'course', () => current.value?.id, () => current.value?.version);

const titlesTranslated = (form: CourseForm): boolean => form.sections.some((section) => section.translations.some(({ title }) => title.trim() !== ''));
const kind: WayKind<CourseForm, Course> = {
  one: 'course',
  many: 'courses',
  api: 'courses',
  listField: 'articleIds',
  invalid: 'INVALID_COURSE',
  empty: emptyCourseForm,
  formOf: courseForm,
  same: sameCourseForm,
  errors: courseFormErrors,
  wordsIn: courseWordsIn,
  withWords: withCourseWords,
  inItsLanguage,
  translationState: courseTranslationState,
  // The words of the course first, then who it is for and the titles of its sections.
  translationLeft: (form, language) => {
    const said = courseWordsIn(form, language);
    if (said.title.trim() === '' || said.description.trim() === '') return 'left';
    return form.audience.trim() !== '' && said.audience.trim() === '' ? 'audience' : 'sections';
  },
  otherTranslated: titlesTranslated,
  invalidTranslation: (form) => `dojo.course.translation.${form.sections.length > 0 ? 'invalidSections' : 'invalid'}`,
  reason: (field, reason) => {
    if (field === 'image') return { key: `dojo.course.imageReasons.${reason}`, max: 0 };
    if (field === 'sections') return { key: `dojo.course.sectionsReasons.${reason}`, max: MAX_COURSE_SECTIONS };
    return { key: `${field === 'articleIds' ? 'dojo.course.articlesReasons' : 'dojo.article.reasons'}.${reason}`, max: MAX_COURSE_ARTICLES };
  },
  stale: (course) => course.articleIds.some((id) => props.articles.every((article) => article.id !== id)),
};

const seenOf = (articleIds: readonly string[]): ArticleListItem[] => articleIds.flatMap((id) => props.articles.filter((article) => article.id === id && article.status === 'PUBLISHED'));
/** Each section as the customer reads it (ADR-0177 §2): its title in the language on screen, or the original, and nothing of one with nothing to read. */
const seenSections = (form: CourseForm, language: CourseForm['language']) =>
  form.sections.length === 0
    ? undefined
    : form.sections.flatMap((section) => {
        const articles = seenOf(form.articleIds).filter((article) => section.articleIds.includes(article.id));
        if (articles.length === 0) return [];
        const written = sectionTitleIn(section, form.language, language).trim();
        return [{ title: written || section.title.trim(), language: written ? language : form.language, articles }];
      });

const titleOf = computed(() => new Map(props.articles.map((article) => [article.id, article.title])));
</script>

<template>
  <WayEditor
    :kind="kind"
    :item="course"
    :product-id="productId"
    :contacts="contacts"
    :context="context"
    :actions="actions"
    @created="emit('created', $event)"
    @changed="emit('changed', $event)"
    @dirty="emit('dirty', $event)"
    @outdated="emit('outdated')"
    @current="current = $event"
  >
    <template #way="{ form, patch, language, checked, error, errorOf, archived, save }">
      <CourseImageField
        :model-value="form.image"
        :course-id="current?.id"
        :product-id="productId"
        :readonly="archived"
        :error="errorOf('image')"
        :actions="actions"
        @update:model-value="patch({ image: $event })"
      />
      <CourseArticles
        :model-value="{ articleIds: form.articleIds, sections: form.sections }"
        :articles="articles"
        :topics="topics ?? []"
        :product-name="productName"
        :language="language"
        :original="form.language"
        :checked="checked"
        :error="error"
        :readonly="archived"
        :adding="adding"
        @update:model-value="patch($event)"
        @save="save"
      />
      <CourseExamStep
        v-if="current"
        :course-id="current.id"
        :loaded="exam"
      />
      <CourseCertificateStep
        :model-value="form.certificate"
        :academy-name="academyName"
        :disabled="archived"
        @update:model-value="patch({ certificate: $event })"
      />
    </template>
    <template #saved="{ item }">
      <p
        v-if="item.image"
        class="cfg-muted"
        data-part="course-saved-image"
      >
        {{ courseImageText(item.image, t) }}
      </p>
      <template
        v-for="(part, at) in item.sections.length > 0 ? item.sections : [{ title: '', articleIds: item.articleIds }]"
        :key="at"
      >
        <p
          v-if="part.title"
          class="cfg-strong"
        >
          {{ part.title }}
        </p>
        <ol>
          <li
            v-for="articleId in part.articleIds"
            :key="articleId"
          >
            {{ titleOf.get(articleId) ?? t('dojo.course.unknownArticle') }}
          </li>
        </ol>
      </template>
    </template>
    <template #preview="{ form, words, language }">
      <CoursePreview
        :title="words.title"
        :description="words.description"
        :audience="words.audience"
        :language="language"
        :articles="seenOf(form.articleIds)"
        :sections="seenSections(form, language)"
        :exam="exam.exam.value?.enabled === true && exam.count.value > 0"
        :certificate="form.certificate && academyName !== null"
      >
        <template #picture>
          <CoursePicture
            :course-id="current?.id"
            :product-id="productId"
            :image="form.image"
          />
        </template>
      </CoursePreview>
    </template>
  </WayEditor>
</template>
