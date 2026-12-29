<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import { stillOf, wantsLessMotion } from '../../utils/animated-image';
import { fetchAttachmentBlob } from '../../utils/attachments';
import UiIcon from '../ui/UiIcon.vue';

/**
 * ADR-0179 §9: an image among the words of an article. One that moves (a GIF) has a button to pause it, as it does for its customers, and is still from the start for whoever asked their device for
 * less motion: until it is known whether it moves, they do not see it. `error`: it cannot be shown. What it is given else goes to the image.
 */
defineOptions({ inheritAttrs: false });
const props = defineProps<{ src: string; alt: string }>();
const emit = defineEmits<{ error: [] }>();
const { t } = useI18n();

/** Its first frame, when it moves. */
const still = ref<string>();
const paused = ref(false);
const unseen = ref(wantsLessMotion());

let looked = false;
let gone = false;
/** The bytes that arrived are read again, from what the browser keeps, for what they say of themselves. */
async function look(): Promise<void> {
  if (looked) return;
  looked = true;
  const file = await fetchAttachmentBlob(props.src);
  const frame = file.ok ? await stillOf(file.blob) : undefined;
  if (gone) return void (frame && URL.revokeObjectURL(frame));
  if (frame === null && unseen.value) return emit('error');
  still.value = frame ?? undefined;
  paused.value = unseen.value && still.value !== undefined;
  unseen.value = false;
}
onBeforeUnmount(() => {
  gone = true;
  if (still.value !== undefined) URL.revokeObjectURL(still.value);
});
</script>

<template>
  <span
    class="image"
    :class="{ 'image--moves': still }"
  >
    <img
      v-bind="$attrs"
      :src="src"
      :alt="alt"
      :style="unseen || paused ? { visibility: 'hidden' } : undefined"
      @load="look"
      @error="emit('error')"
    >
    <img
      v-if="paused"
      class="image__still"
      :src="still"
      :alt="alt"
      data-part="article-image-still"
    >
    <button
      v-if="still"
      type="button"
      class="image__motion"
      data-part="article-image-motion"
      @click="paused = !paused"
    >
      <UiIcon
        :name="paused ? 'play' : 'pause'"
        :size="20"
      />
      <span class="sr-only">{{ t(paused ? 'dojo.article.image.play' : 'dojo.article.image.pause') }}</span>
    </button>
  </span>
</template>

<style scoped>
.image {
  display: contents;
}

/* The button sits on the image, at its corner. */
.image--moves {
  position: relative;
  display: inline-block;
  max-inline-size: 100%;
  vertical-align: middle;
}

/* Its first frame goes over it, so that the words under it stay where they are. */
.image__still {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  border-radius: var(--radius-sm);
}

.image__motion {
  position: absolute;
  inset-block-end: var(--space-2);
  inset-inline-end: var(--space-2);
  display: grid;
  place-items: center;
  inline-size: var(--tap);
  block-size: var(--tap);
  padding: 0;
  color: var(--color-surface);
  background: var(--color-ink);
  border: 2px solid var(--color-surface);
  border-radius: 50%;
  cursor: pointer;
}
</style>
