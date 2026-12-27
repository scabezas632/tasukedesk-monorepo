<script setup lang="ts">
import UiIcon from '../ui/UiIcon.vue';
import type { IconName } from '../ui/icons';

/** A line of a list of bulletins: its mark, its name with what is said of it below, and at the right its tags and the way to it, which the list gives. */
defineProps<{ icon: IconName; title: string; note?: string }>();
</script>

<template>
  <li class="row">
    <UiIcon
      class="row__mark"
      :name="icon"
    />
    <div class="row__words">
      <p class="cfg-strong">
        {{ title }}
      </p>
      <p
        v-if="note"
        class="cfg-muted row__note"
      >
        {{ note }}
      </p>
    </div>
    <slot />
  </li>
</template>

<style scoped>
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-3) var(--space-4);
}

.row + .row:not(.cfg-card) {
  border-top: 1px solid var(--color-line);
}

.row__mark {
  flex: none;
  color: var(--color-ink-muted);
}

.row__words {
  flex: 1 1 14rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.row__note {
  font-size: var(--text-sm);
}
</style>
