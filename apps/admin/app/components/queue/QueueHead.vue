<script setup lang="ts">
/**
 * The head of a work view that lists a queue (the inbox, the escalation queues): one row with the title and, on its baseline, a short sentence (`note`) or what the page gives (`after-title`, the inbox's date), and at
 * the far end its controls (default slot). What only a page has goes under them (`below`, a line of its own that takes the whole row).
 */
defineProps<{ title: string; note?: string }>();
</script>

<template>
  <header
    class="queue-head"
    data-part="queue-head"
  >
    <div class="queue-head__title">
      <h1>{{ title }}</h1>
      <p
        v-if="note"
        class="queue-head__note"
        data-part="queue-note"
      >
        {{ note }}
      </p>
      <slot name="after-title" />
    </div>
    <div
      v-if="$slots.default"
      class="queue-head__tools"
      data-part="queue-tools"
    >
      <slot />
    </div>
    <slot name="below" />
  </header>
</template>

<style scoped>
.queue-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1) var(--space-3);
  padding: var(--space-3) var(--space-4);
}

.queue-head__title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 var(--space-3);
  min-width: 0;
}

.queue-head__tools {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.queue-head__note {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

/* With little room the note goes under the title, so what is beside it stays on its line. */
@container queue (max-width: 62rem) {
  .queue-head__title:has(.queue-head__note) {
    flex: 1 1 0;
  }
}
</style>
