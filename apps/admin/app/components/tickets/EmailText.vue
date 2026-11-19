<script setup lang="ts">
import { ref } from 'vue';
import { attachmentUrl } from '../../utils/attachments';
import type { BodySegment } from '../../utils/email-message';
import LinkedText from './LinkedText.vue';
import MarkedLink from './MarkedLink.vue';

/**
 * A part of a customer's e-mail (ADR-0073 §1): its words as text, never HTML, and each inline image the adapter registered in its place. An image that does not
 * load gives its place back to the words of its marker, `[image: X]`, as if it had never been shown. A bare web address of the words is a link (ADR-0108 §2, `LinkedText`); the
 * words of a marker never are. A marked link is drawn by its words (ADR-0108 §4-§5, `MarkedLink`): the address that followed them is not in the segments, so it is not in
 * the page either, and a copy of the text carries what the agent sees.
 */
defineProps<{
  ticketId: string;
  segments: readonly BodySegment[];
  /** In a signature an image is a logo or a badge: kept to the height of a few lines. */
  compact?: boolean;
}>();
const broken = ref(new Set<number>());
const fail = (start: number): void => {
  broken.value = new Set([...broken.value, start]);
};
</script>

<template>
  <template
    v-for="(segment, index) in segments"
    :key="index"
  >
    <LinkedText
      v-if="segment.kind === 'text'"
      :text="segment.text"
    />
    <MarkedLink
      v-else-if="segment.kind === 'link'"
      :text="segment.text"
      :href="segment.href"
    />
    <template v-else-if="broken.has(segment.start)">{{ segment.marker }}</template>
    <img
      v-else
      class="email-image"
      :class="{ 'email-image--compact': compact }"
      data-part="inline-image"
      :src="attachmentUrl(ticketId, segment.attachmentId, true)"
      :alt="segment.alt"
      loading="lazy"
      @error="fail(segment.start)"
    >
  </template>
</template>

<style scoped>
/* An image of the e-mail in the flow of its words: no wider than the column, and no taller than a screenshot needs, so a large one never pushes the thread away. */
.email-image {
  display: inline-block;
  max-inline-size: min(100%, 32rem);
  max-block-size: 20rem;
  vertical-align: middle;
  border-radius: var(--radius-sm);
}

/* In a signature an image is a logo or a badge: kept to the height of a few lines. */
.email-image--compact {
  max-block-size: 4rem;
}
</style>
