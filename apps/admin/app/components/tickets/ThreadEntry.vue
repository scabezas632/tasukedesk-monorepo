<script setup lang="ts">
import { computed } from 'vue';
import type { SelectMark } from '../../utils/select-marks';
import UiAgentMark from '../ui/UiAgentMark.vue';

/**
 * One message of a conversation on its lane (ADR-0158 §1-§2): the other side (the customer, or the other product of a request) on the leading lane, the help desk
 * on the trailing one, so the side reads by its place before its words. The author's mark sits outside the card, on the lane's outer edge; it is decoration,
 * since the card's head names who wrote it. The card itself comes in the slot, and squares its corner towards the mark (`[data-lane]`).
 */
const props = defineProps<{ lane: 'start' | 'end'; mark: SelectMark }>();

const initials = computed(() => (props.mark.kind === 'initials' ? props.mark.initials : undefined));
const src = computed(() => (props.mark.kind === 'initials' ? props.mark.src : undefined));
const hue = computed(() => (props.mark.kind === 'initials' ? props.mark.hue : undefined));
</script>

<template>
  <li
    class="entry"
    :class="`entry--${lane}`"
    :data-lane="lane"
  >
    <UiAgentMark
      class="entry__mark"
      size="message"
      :initials="initials"
      :src="src"
      :hue="hue"
    />
    <div class="entry__body">
      <slot />
    </div>
  </li>
</template>

<style scoped>
/* The far side stays free (12 % of the thread, between 1.5rem and 6rem), so each side keeps its own column even in the narrow ticket pane. */
.entry {
  --lane-offset: clamp(var(--space-5), 12%, 6rem);

  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
}

.entry--start {
  padding-inline-end: var(--lane-offset);
}

.entry--end {
  flex-direction: row-reverse;
  padding-inline-start: var(--lane-offset);
}

.entry__body {
  display: grid;
  flex: 1;
  gap: var(--space-2);
  min-inline-size: 0;
}
</style>
