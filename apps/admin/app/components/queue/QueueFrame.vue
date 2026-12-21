<script setup lang="ts">
import QueueHead from './QueueHead.vue';

/**
 * The frame of a queue that opens nothing beside its list (the escalations; the inbox has its own, with the pane of the ticket): the head every queue shares (`QueueHead`) with how the list is shown (`tools`), and
 * under it the filters and the list on the whole width of the work area. It is the `queue` container that the head, the filters and the columns of the table give way to.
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
        v-if="$slots.tools"
        #default
      >
        <slot name="tools" />
      </template>
    </QueueHead>
    <slot />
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

.queue-frame :deep(.state) {
  margin: var(--space-4);
}
</style>
