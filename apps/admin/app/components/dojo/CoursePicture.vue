<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { COURSE_PICTURE_SIZE, drawingOfCourse, pictureOfDrawing } from '@tasuke/sdk';
import type { CourseImage } from '@tasuke/sdk';
import { articleImageUrl } from '../../utils/articles';
import UiIcon from '../ui/UiIcon.vue';

/**
 * ADR-0182 §2: the picture of a course as the portal shows it, at 16:9 and as wide as its place, of which nothing is said. An uploaded one that cannot be shown leaves the automatic drawing. That one depends on the
 * course, so a course that is not saved yet (no `courseId`) has none.
 */
const props = defineProps<{ courseId?: string | undefined; productId: string; image: CourseImage | null }>();

const uploaded = computed(() => (props.image?.kind === 'UPLOADED' ? articleImageUrl(props.productId, props.image.imageId) : undefined));
const failed = ref(false);
watch(uploaded, () => (failed.value = false));
const drawn = computed(() => (props.courseId === undefined && props.image?.kind !== 'DRAWING' ? undefined : pictureOfDrawing(drawingOfCourse({ id: props.courseId ?? '', image: props.image }))));
</script>

<template>
  <img
    v-if="uploaded && !failed"
    class="picture"
    :src="uploaded"
    alt=""
    @error="failed = true"
  >
  <svg
    v-else-if="drawn"
    class="picture"
    :viewBox="`0 0 ${COURSE_PICTURE_SIZE.width} ${COURSE_PICTURE_SIZE.height}`"
    aria-hidden="true"
    focusable="false"
  >
    <rect
      :width="COURSE_PICTURE_SIZE.width"
      :height="COURSE_PICTURE_SIZE.height"
      :fill="drawn.ground"
    />
    <path
      v-for="(shape, at) in drawn.shapes"
      :key="at"
      :d="shape.d"
      :fill="shape.fill ?? 'none'"
      :stroke="shape.stroke"
      :stroke-width="shape.width"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
  <span
    v-else
    class="picture picture--none"
    aria-hidden="true"
  >
    <UiIcon
      name="image"
      :size="22"
    />
  </span>
</template>

<style scoped>
.picture {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
}

.picture--none {
  display: grid;
  place-items: center;
  color: var(--color-ink-muted);
  background: var(--color-surface-sunken);
}
</style>
