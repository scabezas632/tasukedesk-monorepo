<script setup lang="ts">
import type { SelectMark } from '../../utils/select-marks';
import PriorityTape from '../tickets/PriorityTape.vue';
import StatusSeal from '../tickets/StatusSeal.vue';
import UiAgentMark from './UiAgentMark.vue';

/**
 * The content of a choice: its word, and the mark it may wear ahead of it (the Word-And-Mark rule: no mark without its word, so it takes both). The glyph of a mark is generated content, so the text of
 * the option stays the word alone: what a screen reader says, what a system list that draws no marks shows (Firefox, a phone), and what `selectOption({ label })` finds.
 */
defineProps<{ word: string; mark?: SelectMark | undefined }>();
// What is guaranteed: each branch of the template is typechecked against its component's props (vue-tsc), and every kind of `SelectMark` is drawn, because
// `__tests__/UiSelectMark.spec.ts` holds a sample per kind in a mapped type (a new kind fails the typecheck until it gets one) and fails when a sample draws no glyph or another kind's.
</script>

<template>
  <span class="select-mark">
    <span
      v-if="mark !== undefined"
      class="select-mark__mark"
      data-part="mark"
      aria-hidden="true"
    >
      <StatusSeal
        v-if="mark.kind === 'seal'"
        :category="mark.category"
        name=""
        word="none"
      />
      <PriorityTape
        v-else-if="mark.kind === 'tape'"
        :priority="mark.priority"
        mark
      />
      <UiAgentMark
        v-else-if="mark.kind === 'initials'"
        :initials="mark.initials"
        :src="mark.src"
        :hue="mark.hue"
      />
      <UiAgentMark v-else-if="mark.kind === 'nobody'" />
    </span>
    <span class="select-mark__word">{{ word }}</span>
  </span>
</template>

<style scoped>
.select-mark {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  max-width: 100%;
}

.select-mark__mark {
  display: inline-flex;
  flex: none;
}

.select-mark__word {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
