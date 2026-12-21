<script setup lang="ts">
import { computed, ref } from 'vue';
import type { EscalationSummary } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import type { EscalationMoves } from '../../utils/escalation-moves';
import UiMenu from '../ui/UiMenu.vue';

/**
 * The «⋯» menu of an escalation, the same in its row and on its card (ADR-0129 §5, ADR-0161 §2): «Abrir», and «Cambiar estado» with the destinations a drag highlights on the board, for the keyboard, the phone and
 * the table. A step that asks for words opens the dialog of the page.
 */
const props = defineProps<{ item: EscalationSummary; number: string; to: RouteLocationRaw; moves: EscalationMoves }>();
const { t } = useI18n();

const targets = computed(() => props.moves.targets(props.item));
const moving = computed(() => props.moves.state.moving[props.item.id] !== undefined);
/** The destinations show inside the menu, under their item (the way the inbox's menu does on a phone). */
const choosing = ref(false);
</script>

<template>
  <UiMenu
    variant="icon"
    part="escalation-menu"
    haspopup="menu"
    panel-role="menu"
    panel-class="card-menu__panel"
    layer
    focus-on-open
    :label="t('escalations.kanban.menu.label', { number })"
    @update:open="choosing = false"
  >
    <template #trigger>
      <span
        class="card-menu__dots"
        aria-hidden="true"
      >⋯</span>
    </template>
    <template #default="{ close, choose }">
      <NuxtLink
        class="card-menu__item"
        role="menuitem"
        data-part="menu-open"
        :to="to"
        @click="close()"
      >
        {{ t('escalations.kanban.menu.open') }}
      </NuxtLink>
      <button
        type="button"
        class="card-menu__item"
        role="menuitem"
        data-part="menu-change-status"
        aria-haspopup="menu"
        :aria-expanded="choosing ? 'true' : 'false'"
        @click="choosing = !choosing"
      >
        <span>{{ t('escalations.kanban.menu.changeStatus') }}</span>
        <span
          class="card-menu__chevron"
          aria-hidden="true"
        >›</span>
      </button>
      <div
        v-if="choosing"
        class="card-menu__sub"
        role="group"
        data-part="status-menu"
        :aria-label="t('escalations.kanban.menu.changeStatusOf', { number })"
      >
        <p
          v-if="targets.length === 0"
          class="card-menu__note"
          role="none"
          data-part="move-note"
        >
          {{ t('escalations.kanban.menu.none') }}
        </p>
        <button
          v-for="target in targets"
          :key="target.to"
          type="button"
          class="card-menu__item"
          role="menuitem"
          data-part="move-target"
          :data-state="target.to"
          :disabled="moving"
          @click="choose(() => moves.move(item, target.to))"
        >
          {{ t(`escalations.state.${target.to}`) }}
        </button>
      </div>
    </template>
  </UiMenu>
</template>

<style scoped>
.card-menu__dots {
  font-size: var(--text-lg);
  line-height: 1;
}

:deep(.card-menu__panel) {
  display: grid;
  min-inline-size: 13rem;
  max-inline-size: calc(100vw - 2 * var(--space-2));
  padding-block: var(--space-1);
}

.card-menu__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-block-size: 2.25rem;
  padding: var(--space-1) var(--space-3);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink);
  text-align: start;
  text-decoration: none;
  background: transparent;
  border: 0;
  cursor: pointer;
}

.card-menu__item:hover:not(:disabled),
.card-menu__item:focus-visible,
.card-menu__item[aria-expanded='true'] {
  background: var(--color-surface-sunken);
}

.card-menu__item:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.card-menu__item:disabled {
  color: var(--color-ink-muted);
  cursor: progress;
}

.card-menu__chevron {
  color: var(--color-ink-muted);
  font-size: var(--text-md);
  line-height: 1;
}

.card-menu__sub {
  display: grid;
  padding-inline-start: var(--space-3);
}

.card-menu__note {
  padding: var(--space-1) var(--space-3);
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

@media (pointer: coarse) {
  .card-menu__item {
    min-block-size: var(--tap);
  }
}
</style>
