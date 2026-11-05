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
// A kind of mark the template does not draw breaks the typecheck here, instead of drawing nothing or another kind's glyph.
const EVERY_MARK_IS_DRAWN: Exclude<SelectMark['kind'], 'seal' | 'tape' | 'initials' | 'nobody'> extends never ? true : never = true;
void EVERY_MARK_IS_DRAWN;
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
