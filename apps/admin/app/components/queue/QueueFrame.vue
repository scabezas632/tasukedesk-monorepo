<script setup lang="ts">
import QueueHead from './QueueHead.vue';

/**
 * The frame of an escalation queue: the head every queue shares (`QueueHead`) with what chooses the content (`filters` slot), and under it the content, on the whole width of the work area. It is the `queue` container
 * the columns of a table give way to. A select's label sits beside it, and short of room the note goes under the title before the filters leave the row.
 */
defineProps<{ title: string; note?: string }>();
</script>

<template>
  <div class="queue-frame">
    <QueueHead
      :title="title"
      :note="note"
    >
      <template
        v-if="$slots.filters"
        #default
      >
        <slot name="filters" />
      </template>
    </QueueHead>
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

.queue-frame :deep(.queue-head__title) {
  flex: 1 1 18rem;
}

.queue-frame :deep(.queue-head__tools) {
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  min-width: 0;
  max-width: 100%;
}

.queue-frame :deep(.queue-head__tools .field) {
  flex-direction: row;
  align-items: center;
  gap: var(--space-2);
  max-width: 100%;
}

.queue-frame :deep(.queue-head__tools .field__label) {
  white-space: nowrap;
}

.queue-frame :deep(.queue-head__tools .field__control) {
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
