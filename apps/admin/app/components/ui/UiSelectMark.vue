<script setup lang="ts">
import { computed } from 'vue';
import type { Component } from 'vue';
import type { SelectMark } from '../../utils/select-marks';
import PriorityTape from '../tickets/PriorityTape.vue';
import StatusSeal from '../tickets/StatusSeal.vue';
import UiAgentMark from './UiAgentMark.vue';

/**
 * The content of a choice: its word, and the mark it may wear ahead of it (the Word-And-Mark rule: no mark without its word, so it takes both). The glyph of a mark is generated content, so the text of
 * the option stays the word alone: what a screen reader says, what a system list that draws no marks shows (Firefox, a phone), and what `selectOption({ label })` finds.
 */
const props = defineProps<{ word: string; mark?: SelectMark | undefined }>();

/**
 * One renderer per kind of mark, and the template draws whichever this map returns: a kind with no entry breaks the typecheck (the mapped type asks for every kind), so the guard and the template
 * cannot drift apart.
 */
type Drawn = { readonly is: Component; readonly props: Record<string, unknown> };
type MarkOf<K extends SelectMark['kind']> = Extract<SelectMark, { kind: K }>;
// The linter cannot read the type of a single-file component imported here, so each is named a Component once.
const [Seal, Tape, Agent] = [StatusSeal, PriorityTape, UiAgentMark] as Component[] as [Component, Component, Component];
const RENDERERS: { readonly [K in SelectMark['kind']]: (mark: MarkOf<K>) => Drawn } = {
  seal: (mark) => ({ is: Seal, props: { category: mark.category, name: '', word: 'none' } }),
  tape: (mark) => ({ is: Tape, props: { priority: mark.priority, mark: true } }),
  initials: (mark) => ({ is: Agent, props: { initials: mark.initials } }),
  nobody: () => ({ is: Agent, props: {} }),
};
const draw = <K extends SelectMark['kind']>(mark: MarkOf<K>): Drawn => (RENDERERS[mark.kind] as (mark: MarkOf<K>) => Drawn)(mark);
const drawn = computed<Drawn | undefined>(() => (props.mark === undefined ? undefined : draw(props.mark)));
</script>

<template>
  <span class="select-mark">
    <span
      v-if="drawn !== undefined"
      class="select-mark__mark"
      data-part="mark"
      aria-hidden="true"
    >
      <component
        :is="drawn.is"
        v-bind="drawn.props"
      />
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
