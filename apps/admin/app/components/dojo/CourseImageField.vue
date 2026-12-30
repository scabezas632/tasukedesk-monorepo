<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import { COURSE_DRAWING_VARIANTS, COURSE_GALLERY } from '@tasuke/sdk';
import type { CourseDrawing, CourseDrawingCategory, CourseDrawingVariant, CourseImage } from '@tasuke/sdk';
import { COURSE_IMAGE_TYPES, courseImageText } from '../../utils/courses';
import type { CourseActions } from '../../utils/courses';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';
import CoursePicture from './CoursePicture.vue';

/**
 * ADR-0182 §2: the image of a course: a drawing of the gallery, one that is uploaded, or its automatic drawing (`null`). What it has is always in sight, and the ways to change it open under it. It is saved with the
 * rest; a file goes up as soon as it is picked, and a choice made meanwhile is the one that stays. `error`: what the API refused of it. The gallery shows one category at a time, each drawing in its two variants
 * of colour (ADR-0184), and opens on the category of the drawing it has.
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
const isChosen = (drawing: CourseDrawing, variant: CourseDrawingVariant): boolean => image.value?.kind === 'DRAWING' && image.value.drawing === drawing && (image.value.variant ?? 'FIRST') === variant;
const category = ref<CourseDrawingCategory>('GENERAL');
const categories = computed(() => COURSE_GALLERY.map((of) => ({ value: of.category, label: t(`dojo.course.image.categories.${of.category}`) })));
const drawings = computed(() => COURSE_GALLERY.find((of) => of.category === category.value)?.drawings ?? []);
function toggle(): void {
  open.value = !open.value;
  const { value } = image;
  if (open.value && value?.kind === 'DRAWING') category.value = COURSE_GALLERY.find((of) => of.drawings.includes(value.drawing))?.category ?? category.value;
}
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
        @click="toggle"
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
      <UiSelect
        class="image__category"
        :label="t('dojo.course.image.category')"
        :model-value="category"
        :options="categories"
        data-part="course-image-category"
        @update:model-value="category = $event as CourseDrawingCategory"
      />
      <fieldset
        class="gallery"
        data-part="course-image-gallery"
      >
        <legend>{{ t('dojo.course.image.gallery') }}</legend>
        <div
          v-for="drawing in drawings"
          :key="drawing"
          class="drawing"
        >
          <label
            v-for="variant in COURSE_DRAWING_VARIANTS"
            :key="variant"
            class="variant"
            :data-selected="isChosen(drawing, variant) ? 'true' : 'false'"
          >
            <CoursePicture
              :product-id="productId"
              :image="{ kind: 'DRAWING', drawing, variant }"
            />
            <input
              type="radio"
              :name="`${id}-drawing`"
              :value="`${drawing} ${variant}`"
              :checked="isChosen(drawing, variant)"
              :aria-label="variant === 'SECOND' ? t('dojo.course.image.second', { name: t(`dojo.course.image.drawings.${drawing}`) }) : t(`dojo.course.image.drawings.${drawing}`)"
              @change="choose({ kind: 'DRAWING', drawing, variant })"
            >
            <span
              v-if="isChosen(drawing, variant)"
              class="variant__mark"
            >
              <UiIcon
                name="check"
                :size="16"
              />
            </span>
          </label>
          <span
            class="drawing__name"
            aria-hidden="true"
          >{{ t(`dojo.course.image.drawings.${drawing}`) }}</span>
        </div>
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
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr));
  gap: var(--space-4) var(--space-3);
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

/* A drawing in its two variants, under its one name. */
.drawing {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-1) var(--space-2);
  align-content: start;
  min-width: 0;
}

.drawing__name {
  grid-column: 1 / -1;
  min-width: 0;
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}

/* As an option card: flat, its edge says that it can be chosen, and the 2 px one which one is. */
.variant {
  position: relative;
  display: grid;
  min-height: var(--tap);
  overflow: hidden;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  cursor: pointer;
}

.variant:hover {
  border-color: var(--color-ink-muted);
}

.variant[data-selected='true'] {
  border-color: var(--color-action-text);
}

/* Over the picture, which would cover a shadow inside the card. */
.variant[data-selected='true']::after {
  position: absolute;
  inset: 0;
  content: '';
  border: 2px solid var(--color-action-text);
  border-radius: calc(var(--radius-md) - 1px);
  pointer-events: none;
}

.variant:has(input:focus-visible) {
  outline: var(--focus-ring);
  outline-offset: var(--focus-offset);
}

/* The whole picture is what is pressed: the button of the choice covers it unseen, and the chosen one has a mark on a ground of its own. */
.variant input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

.variant__mark {
  position: absolute;
  inset-block-start: var(--space-2);
  inset-inline-end: var(--space-2);
  display: grid;
  place-items: center;
  width: 1.5rem;
  height: 1.5rem;
  color: var(--color-action-ink);
  background: var(--color-action);
  border: 2px solid var(--color-surface);
  border-radius: 50%;
  pointer-events: none;
}

.image__category {
  max-width: 18rem;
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
