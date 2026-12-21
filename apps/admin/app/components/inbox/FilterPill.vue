<script setup lang="ts" generic="F = Filters">
import { computed, useTemplateRef } from 'vue';
import type { FilterField } from '../../composables/useFilterFields';
import type { Filters } from '../../utils/ticket-query';
import UiIcon from '../ui/UiIcon.vue';
import UiMenu from '../ui/UiMenu.vue';
import FilterEditor from './FilterEditor.vue';

/**
 * ADR-0159 §1: one filter on the line. Its button says its name and, once it is on, what is chosen (two values by name, or the first and how many more), and opens what chooses it; the × beside it takes the
 * whole filter off. A filter with nothing to choose (`fixed`) is its words and its ×. The panel is a layer over the page, so no table clips it.
 */
const props = defineProps<{ field: FilterField<F> }>();
const emit = defineEmits<{ change: [filters: F]; clear: []; closed: [] }>();
const { t } = useI18n();

const on = computed(() => props.field.said.length > 0);
const summary = computed(() => {
  const [first = '', ...others] = props.field.said;
  return others.length > 1 ? t('inbox.filters.several', { first, count: others.length }) : props.field.said.join(', ');
});

const root = useTemplateRef<HTMLElement>('root');
const menu = useTemplateRef<{ openAt: (point: undefined, back: HTMLElement | null) => Promise<void> }>('menu');
defineExpose({
  /** Opens it from somewhere else, which gets the focus back when it closes. */
  open: (back: HTMLElement | null): void => void menu.value?.openAt(undefined, back),
  focus: (): void => root.value?.querySelector<HTMLElement>('[data-part="filter-trigger"]')?.focus(),
});
</script>

<template>
  <div
    ref="root"
    class="pill"
    :class="{ 'pill--on': on }"
    :data-filter="field.id"
  >
    <span
      v-if="field.value.kind === 'fixed'"
      class="pill__said pill__said--fixed"
      data-part="filter-said"
    ><span class="pill__name">{{ t('common.selectedOne', { label: field.label, value: '' }) }}</span><strong class="pill__value">{{ summary }}</strong></span>
    <UiMenu
      v-else
      ref="menu"
      variant="quiet"
      :haspopup="field.value.kind === 'days' ? 'dialog' : 'false'"
      layer
      align="start"
      focus-on-open
      focus-target="[data-calendar-focus]"
      part="filter-trigger"
      trigger-class="pill__trigger"
      panel-class="pill__panel"
      @update:open="(open) => !open && emit('closed')"
    >
      <template #trigger>
        <span
          class="pill__said"
          data-part="filter-said"
        ><template v-if="on"><span class="pill__name">{{ t('common.selectedOne', { label: field.label, value: '' }) }}</span><strong class="pill__value">{{ summary }}</strong></template><template v-else>{{ field.label }}</template></span>
        <UiIcon
          v-if="!on"
          class="pill__chevron"
          name="chevron-down"
          :size="16"
        />
      </template>
      <template #default="{ close }">
        <FilterEditor
          :field="field"
          @change="emit('change', $event)"
          @done="close()"
        />
      </template>
    </UiMenu>
    <button
      v-if="on"
      type="button"
      class="pill__clear"
      data-part="filter-clear"
      :aria-label="t('inbox.filters.remove', { filter: t('common.selectedOne', { label: field.label, value: field.said.join(', ') }) })"
      @click="emit('clear')"
    >
      <UiIcon
        name="x"
        :size="14"
      />
    </button>
  </div>
</template>

<style scoped>
.pill {
  display: inline-flex;
  align-items: stretch;
  min-width: 0;
  height: var(--control-height);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.pill--on {
  background: var(--color-selected);
  border-color: var(--color-action-text);
}

.pill :deep(.menu) {
  display: flex;
  min-width: 0;
}

.pill :deep(.pill__trigger) {
  min-height: 0;
  max-width: 16rem;
  padding: 0 var(--space-2) 0 0.625rem;
  font-weight: 500;
  color: var(--color-ink);
  border: 0;
  border-radius: calc(var(--radius-sm) - 1px);
}

.pill :deep(.pill__trigger .btn__label) {
  min-width: 0;
  max-width: 100%;
  gap: 0.375rem;
}

.pill--on :deep(.pill__trigger:hover:not(:disabled)) {
  background: transparent;
}

.pill__said {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pill__said--fixed {
  align-self: center;
  max-width: 16rem;
  padding-inline-start: 0.625rem;
}

.pill__value {
  font-weight: 700;
}

.pill__chevron {
  color: var(--color-ink-muted);
}

.pill__clear {
  display: grid;
  place-items: center;
  flex: none;
  width: 1.875rem;
  padding: 0;
  color: var(--color-ink-muted);
  background: transparent;
  border: 0;
  border-radius: calc(var(--radius-sm) - 1px);
  cursor: pointer;
}

.pill__clear:hover {
  color: var(--color-ink);
}

.pill :deep(.pill__panel) {
  min-width: 14rem;
  max-width: min(22rem, 90vw);
}
</style>
