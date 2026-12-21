<script setup lang="ts">
import UiIcon from './UiIcon.vue';

/**
 * A column header the table can be sorted by: a real button inside a `th` that carries `aria-sort`. The arrow repeats the state in a shape, not only in the attribute; `hint` says in a tooltip what the
 * column sorts by. The slot takes the place of the label.
 */
withDefaults(defineProps<{ label: string; direction: 'ascending' | 'descending' | 'none'; hint?: string | undefined }>(), { hint: undefined });
defineEmits<{ sort: [] }>();
</script>

<template>
  <th
    scope="col"
    role="columnheader"
    :aria-sort="direction"
  >
    <button
      class="sort"
      :class="{ 'sort--on': direction !== 'none' }"
      type="button"
      :title="hint"
      @click="$emit('sort')"
    >
      <slot>{{ label }}</slot>
      <UiIcon
        v-if="direction !== 'none'"
        :name="direction === 'ascending' ? 'arrow-up' : 'arrow-down'"
        :size="14"
      />
    </button>
  </th>
</template>

<style scoped>
.sort {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  max-width: 100%;
  min-height: 1.75rem;
  margin-inline-start: calc(-1 * var(--space-1));
  padding: 0 var(--space-1);
  font: inherit;
  font-weight: 700;
  white-space: nowrap;
  color: inherit;
  text-transform: inherit;
  letter-spacing: inherit;
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.sort:hover {
  color: var(--color-ink);
  background: var(--color-line-tint);
}

.sort--on {
  color: var(--color-ink);
}
</style>
