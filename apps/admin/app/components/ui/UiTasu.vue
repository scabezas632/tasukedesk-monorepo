<script setup lang="ts">
import { computed } from 'vue';

/**
 * Tasu, the tanuki of the brand, at the key moments of the product and nowhere else: hello (login), inbox zero, searching (no results, ticket not found), fixing (errors), at work (a product with
 * nothing in it yet), resting (the session ended); the avatar for small notices. Never in a working row. The art is decorative (`alt=""`) when the copy beside it already says the moment,
 * and carries its own text (`alt`, from i18n) when it stands alone. The files are web copies of docs/brand (public/brand/provenance.json).
 */
export type TasuPose = 'hello' | 'inbox-zero' | 'searching' | 'fixing' | 'at-work' | 'resting' | 'avatar';

const props = withDefaults(defineProps<{ pose: TasuPose; alt?: string; height?: string }>(), { alt: '', height: undefined });

/** The pixel size of each web copy, so the browser reserves the room before the image arrives. */
const SIZES: Readonly<Record<TasuPose, readonly [number, number]>> = {
  hello: [473, 560],
  'inbox-zero': [560, 551],
  searching: [457, 560],
  fixing: [489, 560],
  'at-work': [496, 560],
  resting: [501, 560],
  avatar: [154, 160],
};
const size = computed(() => SIZES[props.pose]);
</script>

<template>
  <img
    class="tasu"
    :class="`tasu--${pose}`"
    :src="`/brand/tasu-${pose}.webp`"
    :alt="alt"
    :width="size[0]"
    :height="size[1]"
    :style="height === undefined ? undefined : { height }"
    data-part="tasu"
    decoding="async"
  >
</template>

<style scoped>
.tasu {
  display: block;
  flex: none;
  width: auto;
  height: 8.5rem;
  max-width: 100%;
  object-fit: contain;
}

.tasu--avatar {
  height: 2.5rem;
}
</style>
