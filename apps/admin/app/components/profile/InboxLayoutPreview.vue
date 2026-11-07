<script setup lang="ts">
/**
 * A sketch of a layout of the inbox (ADR-0064 §1): the table, a sheet of rows beside the open ticket's pane, or the board, a column per status. Lines and blocks only, in the
 * neutral tones of the canvas and its surfaces (no tape, no seal: it says the shape, not a ticket). Decoration: the option card hides it from assistive technology.
 */
defineProps<{ layout: 'table' | 'kanban' }>();
</script>

<template>
  <span
    class="sketch"
    :class="`sketch--${layout}`"
  >
    <template v-if="layout === 'table'">
      <span class="sketch__sheet">
        <span
          v-for="width in [80, 65, 75, 55]"
          :key="width"
          class="sketch__line"
          :style="{ width: `${width}%` }"
        />
      </span>
      <span class="sketch__sheet sketch__sheet--pane">
        <span
          class="sketch__line sketch__line--title"
          style="width: 60%"
        />
        <span
          class="sketch__line sketch__line--thin"
          style="width: 90%"
        />
        <span
          class="sketch__line sketch__line--thin"
          style="width: 85%"
        />
      </span>
    </template>
    <template v-else>
      <span
        v-for="column in 3"
        :key="column"
        class="sketch__column"
      >
        <span
          v-for="card in 4 - column"
          :key="card"
          class="sketch__card"
        />
      </span>
    </template>
  </span>
</template>

<style scoped>
.sketch {
  display: flex;
  gap: var(--space-2);
  height: 7rem;
  padding: var(--space-2);
  background: var(--color-ground);
}

.sketch__sheet,
.sketch__column {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-2);
  background: var(--color-surface);
  border-radius: var(--radius-sm);
}

.sketch__sheet--pane {
  box-shadow: var(--shadow-pane);
}

.sketch__column {
  background: var(--color-surface-sunken);
}

.sketch__line {
  display: block;
  height: 0.625rem;
  background: var(--color-line);
  border-radius: var(--radius-sm);
}

.sketch__line--title {
  height: 0.875rem;
}

.sketch__line--thin {
  height: 0.5rem;
}

.sketch__card {
  display: block;
  height: 1.25rem;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}
</style>
