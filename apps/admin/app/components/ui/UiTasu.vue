<script setup lang="ts">
import { computed } from 'vue';
import type { TasuCategory } from '@tasuke/sdk';
import { usePanelTasu } from '../../composables/usePanelTasu';
import { tasuPicture } from '../../utils/tasu';
import type { TasuPose } from '../../utils/tasu';

/**
 * Tasu, the tanuki of the brand, at the key moments of the product and nowhere else: hello (login), inbox zero, searching (no results, ticket not found), fixing (errors), at work (a product with
 * nothing in it yet), resting (the session ended); the avatar for small notices. Never in a working row. The art is decorative (`alt=""`) when the copy beside it already says the moment,
 * and carries its own text (`alt`, from i18n) when it stands alone. It is the Tasu of the organization's category (ADR-0185 §3); a preview says the `category` it draws.
 */
const props = withDefaults(defineProps<{ pose: TasuPose; alt?: string; height?: string; category?: TasuCategory }>(), { alt: '', height: undefined, category: undefined });

const { category: worn } = usePanelTasu();
const picture = computed(() => tasuPicture(props.pose, props.category ?? worn.value));
</script>

<template>
  <img
    class="tasu"
    :class="`tasu--${pose}`"
    :src="picture.src"
    :alt="alt"
    :width="picture.width"
    :height="picture.height"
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
