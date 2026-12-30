<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import { COURSE_DRAWINGS } from '@tasuke/sdk';
import type { CourseDrawing, CourseImage } from '@tasuke/sdk';
import { COURSE_IMAGE_TYPES, courseImageText } from '../../utils/courses';
import type { CourseActions } from '../../utils/courses';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import CoursePicture from './CoursePicture.vue';

/**
 * ADR-0182 §2: the image of a course: a drawing of the gallery, one that is uploaded, or its automatic drawing (`null`). What it has is always in sight, and the ways to change it open under it. It is saved with the
 * rest; a file goes up as soon as it is picked, and a choice made meanwhile is the one that stays. `error`: what the API refused of it.
 */
const image = defineModel<CourseImage | null>({ required: true });
const props = defineProps<{ courseId?: string | undefined; productId: string; readonly?: boolean; error?: string | undefined; actions: Pick<CourseActions, 'uploadImage'> }>();
const { t, te } = useI18n();
const id = useId();
const picker = useTemplateRef<HTMLInputElement>('picker');
const root = useTemplateRef<HTMLElement>('root');

const open = ref(false);
const uploading = ref(false);
const failure = ref<string>();
const problem = computed(() => failure.value ?? props.error);
const chosen = computed(() => (image.value?.kind === 'DRAWING' ? image.value.drawing : undefined));
const says = computed(() => {
  if (image.value !== null) return courseImageText(image.value, t);
  return t(props.courseId === undefined ? 'dojo.course.image.automaticLater' : 'dojo.course.image.automatic');
});

/** Counts the choices: a file that arrives after another one was made is not the last. */
let choices = 0;
function choose(next: CourseImage | null): void {
  choices += 1;
  failure.value = undefined;
  image.value = next;
}
const draw = (drawing: CourseDrawing): void => choose({ kind: 'DRAWING', drawing });
/** The button that was pressed is gone with the choice it takes away: the focus goes to the one that opens this. */
function backToAutomatic(): void {
  choose(null);
  void nextTick(() => root.value?.querySelector<HTMLElement>('[data-part="course-image-change"]')?.focus());
}

async function picked(event: Event): Promise<void> {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  target.value = '';
  if (file === undefined || uploading.value) return;
  const choice = (choices += 1);
  failure.value = undefined;
  uploading.value = true;
  const outcome = await props.actions.uploadImage(props.productId, file).finally(() => (uploading.value = false));
  if (choice !== choices) return;
  if (outcome.ok) choose({ kind: 'UPLOADED', imageId: outcome.id });
  else failure.value = outcome.code === 'UNSUPPORTED_ARTICLE_IMAGE_TYPE' ? t('dojo.course.image.unsupported') : t(problemMessageKey(outcome.code, (key) => te(key)));
}
</script>

<template>
  <section
    ref="root"
    class="image"
    :aria-labelledby="`${id}-title`"
    data-part="course-image"
  >
    <div class="image__now">
      <div
        class="image__picture"
        data-part="course-image-now"
      >
        <CoursePicture
          :course-id="courseId"
          :product-id="productId"
          :image="image"
        />
      </div>
      <div class="image__what">
        <h2 :id="`${id}-title`">
          {{ t('dojo.course.image.title') }}
        </h2>
        <p
          aria-live="polite"
          data-part="course-image-is"
        >
          {{ says }}
        </p>
        <p class="image__hint">
          {{ t('dojo.course.image.hint') }}
        </p>
      </div>
      <UiButton
        v-if="!readonly"
        variant="quiet"
        data-part="course-image-change"
        :aria-expanded="open ? 'true' : 'false'"
        :aria-controls="`${id}-ways`"
        @click="open = !open"
      >
        {{ t('dojo.course.image.change') }}
        <UiIcon
          :name="open ? 'chevron-up' : 'chevron-down'"
          :size="18"
        />
      </UiButton>
    </div>

    <UiNotice
      v-if="problem"
      tone="error"
      compact
      data-part="course-image-error"
    >
      {{ problem }}
    </UiNotice>

    <div
      v-if="open && !readonly"
      :id="`${id}-ways`"
      class="image__ways"
    >
      <fieldset
        class="gallery"
        data-part="course-image-gallery"
      >
        <legend>{{ t('dojo.course.image.gallery') }}</legend>
        <label
          v-for="drawing in COURSE_DRAWINGS"
          :key="drawing"
          class="drawing"
          :data-selected="drawing === chosen ? 'true' : 'false'"
        >
          <CoursePicture
            :product-id="productId"
            :image="{ kind: 'DRAWING', drawing }"
          />
          <span class="drawing__name">
            <input
              type="radio"
              :name="`${id}-drawing`"
              :value="drawing"
              :checked="drawing === chosen"
              @change="draw(drawing)"
            >
            {{ t(`dojo.course.image.drawings.${drawing}`) }}
          </span>
        </label>
      </fieldset>
      <div class="image__upload">
        <input
          ref="picker"
          class="sr-only"
          type="file"
          :accept="COURSE_IMAGE_TYPES.join(',')"
          tabindex="-1"
          aria-hidden="true"
          @change="picked"
        >
        <div class="image__actions">
          <UiButton
            variant="secondary"
            :busy="uploading"
            data-part="course-image-upload"
            :aria-describedby="`${id}-upload`"
            @click="picker?.click()"
          >
            {{ t('dojo.course.image.upload') }}
          </UiButton>
          <UiButton
            v-if="image !== null"
            variant="quiet"
            data-part="course-image-automatic"
            @click="backToAutomatic"
          >
            {{ t('dojo.course.image.backToAutomatic') }}
          </UiButton>
        </div>
        <p
          :id="`${id}-upload`"
          class="image__hint"
        >
          {{ t('dojo.course.image.uploadHint') }}
        </p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.image {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  margin-block-end: var(--space-5);
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.image p,
.image h2 {
  margin: 0;
}

.image__now {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: center;
}

.image__picture {
  flex: none;
  width: 8rem;
  overflow: hidden;
  border-radius: var(--radius-sm);
}

.image__what {
  flex: 1 1 10rem;
  min-width: 0;
  font-size: var(--text-sm);
}

.image__what h2 {
  font-family: var(--font-ui);
  font-size: var(--text-base);
}

.image .image__hint {
  max-width: 65ch;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.image__ways {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  padding-block-start: var(--space-3);
  border-block-start: 1px solid var(--color-line);
}

.gallery {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr));
  gap: var(--space-3);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.gallery legend {
  padding: 0;
  margin-block-end: var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
}

/* As an option card: flat, its edge says that it can be chosen, and the 2 px one which one is. */
.drawing {
  position: relative;
  display: grid;
  overflow: hidden;
  font-size: var(--text-sm);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  cursor: pointer;
}

.drawing:hover {
  background: var(--color-surface-sunken);
}

.drawing[data-selected='true'] {
  font-weight: 700;
  border-color: var(--color-action-text);
}

/* Over the picture, which would cover a shadow inside the card. */
.drawing[data-selected='true']::after {
  position: absolute;
  inset: 0;
  content: '';
  border: 1px solid var(--color-action-text);
  border-radius: calc(var(--radius-md) - 1px);
  pointer-events: none;
}

.drawing:has(input:focus-visible) {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}

.drawing__name {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  min-height: var(--tap);
  padding-inline: var(--space-2);
  overflow-wrap: anywhere;
}

.drawing input {
  flex: none;
  width: 1.125rem;
  height: 1.125rem;
  margin: 0;
}

.drawing input:focus-visible {
  outline: none;
}

.image__upload {
  display: grid;
  gap: var(--space-2);
}

.image__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
