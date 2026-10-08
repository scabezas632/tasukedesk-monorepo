<script setup lang="ts">
import UiIcon from './UiIcon.vue';

/** A column header the table can be sorted by: a real button inside a `th` that carries `aria-sort`. The arrow repeats the state in a shape, not only in the attribute. */
defineProps<{ label: string; direction: 'ascending' | 'descending' | 'none' }>();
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
      type="button"
      @click="$emit('sort')"
    >
      {{ label }}
      <UiIcon
        v-if="direction !== 'none'"
        :name="direction === 'ascending' ? 'chevron-up' : 'chevron-down'"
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
  min-height: 2rem;
  padding: 0;
  font: inherit;
  font-weight: 700;
  color: inherit;
  text-transform: inherit;
  letter-spacing: inherit;
  background: transparent;
  border: 0;
  cursor: pointer;
}
</style>
