<script setup lang="ts">
/**
 * The frame of a work view that lists a queue, on the measures of the inbox's head: one row with the title (`note`, a short sentence, on its baseline, where the inbox has its date) and, at the far end, what chooses
 * the content (`filters` slot); under it the content, on the whole width of the work area. It is the `queue` container the columns of a table give way to. A select's label sits beside it, so the head stays one row.
 */
defineProps<{ title: string; note?: string }>();
</script>

<template>
  <div class="queue-frame">
    <header
      class="queue-frame__head"
      data-part="queue-head"
    >
      <div class="queue-frame__title">
        <h1>{{ title }}</h1>
        <p
          v-if="note"
          class="queue-frame__note"
          data-part="queue-note"
        >
          {{ note }}
        </p>
      </div>
      <div
        v-if="$slots.filters"
        class="queue-frame__filters"
        data-part="queue-filters"
      >
        <slot name="filters" />
      </div>
    </header>
    <div class="queue-frame__body">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.queue-frame {
  container: queue / inline-size;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  min-width: 0;
  padding-block-end: var(--space-6);
}

.queue-frame__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1) var(--space-3);
  padding: var(--space-3) var(--space-4);
}

/* It gives way before the filters do: short of room, the note goes under the title and the filters stay on the row. */
.queue-frame__title {
  display: flex;
  flex: 1 1 18rem;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 var(--space-3);
  min-width: 0;
}

.queue-frame__note {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.queue-frame__filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  min-width: 0;
  max-width: 100%;
}

.queue-frame__filters :deep(.field) {
  flex-direction: row;
  align-items: center;
  gap: var(--space-2);
  max-width: 100%;
}

.queue-frame__filters :deep(.field__label) {
  white-space: nowrap;
}

.queue-frame__filters :deep(.field__control) {
  align-self: center;
  min-width: 0;
}

.queue-frame__body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
}

/* What is not the sheet keeps the inset the table gives it. */
.queue-frame__body > :deep(.state) {
  margin-inline: var(--space-4);
}

.queue-frame__body > :deep(.notice) {
  margin-inline: var(--space-3);
}
</style>
