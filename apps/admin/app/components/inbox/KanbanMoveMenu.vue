<script setup lang="ts">
import type { Move } from '../../utils/transitions';
import UiButton from '../ui/UiButton.vue';
import UiMenu from '../ui/UiMenu.vue';

/**
 * «Mover a…» of a card of the kanban board (ADR-0064 §7), presentational: the keyboard's way to move a card, and the only one on a narrow screen. It lists the destinations it is given
 * (the same a drag highlights) and asks for the one pressed; the arrows, Home, End and Escape work as in every menu of the panel. While the destinations are read, when they could
 * not be, or when there are none, it says so in words.
 */
defineProps<{ number: string; targets: readonly Move[] | undefined; failed: boolean }>();
const emit = defineEmits<{ move: [statusId: string] }>();
const { t } = useI18n();

function pick(statusId: string, close: () => void): void {
  close();
  emit('move', statusId);
}
</script>

<template>
  <UiMenu
    class="move"
    variant="quiet"
    part="move-trigger"
    panel-class="move__panel"
    :label="t('inbox.kanban.move.label', { number })"
  >
    <template #trigger>{{ t('inbox.kanban.move.trigger') }}</template>
    <template #default="{ close }">
      <p
        v-if="targets === undefined || targets.length === 0"
        class="move__note"
        data-part="move-note"
      >
        {{ targets !== undefined ? t('inbox.kanban.move.none') : failed ? t('inbox.kanban.move.failed') : t('inbox.kanban.move.loading') }}
      </p>
      <template v-else>
        <UiButton
          v-for="target in targets"
          :key="target.statusId"
          class="move__target"
          variant="quiet"
          data-part="move-target"
          :data-status-id="target.statusId"
          @click="pick(target.statusId, close)"
        >
          {{ target.name }}
        </UiButton>
      </template>
    </template>
  </UiMenu>
</template>

<style scoped>
.move :deep(.move__panel) {
  display: grid;
  justify-items: stretch;
  gap: var(--space-1);
  padding-block-start: var(--space-1);
}

.move__target {
  justify-content: flex-start;
  text-align: start;
}

.move__note {
  padding: var(--space-1) var(--space-2);
  color: var(--color-ink-muted);
}
</style>
