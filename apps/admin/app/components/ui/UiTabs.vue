<script setup lang="ts">
import { computed, useId } from 'vue';

/** Tabs with automatic activation: the arrow keys move the selection (wrapping), Home and End jump, and only the selected tab is in the tab order. The slot draws a tab in place of its label. */
const props = defineProps<{ tabs: ReadonlyArray<{ id: string; label: string }>; modelValue: string; label: string }>();
const emit = defineEmits<{ 'update:modelValue': [id: string] }>();
const uid = useId();
/** The tab that takes the focus: the selected one, or the first when the model matches none, so the keyboard can always reach the list. */
const tabbable = computed(() => (props.tabs.some((tab) => tab.id === props.modelValue) ? props.modelValue : props.tabs[0]?.id));

function onKey(event: KeyboardEvent, index: number): void {
  const last = props.tabs.length - 1;
  const target = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[event.key];
  if (target === undefined) return;
  event.preventDefault();
  const next = props.tabs[target];
  if (next === undefined) return;
  emit('update:modelValue', next.id);
  (event.currentTarget as HTMLElement | null)?.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]')[target]?.focus();
}
</script>

<template>
  <div
    class="tabs"
    role="tablist"
    :aria-label="label"
  >
    <button
      v-for="(tab, index) in tabs"
      :id="`${uid}-tab-${tab.id}`"
      :key="tab.id"
      class="tabs__tab"
      type="button"
      role="tab"
      :aria-selected="tab.id === modelValue ? 'true' : 'false'"
      :tabindex="tab.id === tabbable ? 0 : -1"
      @click="emit('update:modelValue', tab.id)"
      @keydown="onKey($event, index)"
    >
      <slot :index="index">
        {{ tab.label }}
      </slot>
    </button>
  </div>
</template>

<style scoped>
.tabs {
  display: flex;
  gap: var(--space-1);
  overflow-x: auto;
  border-bottom: 1px solid var(--color-line);
}

.tabs__tab {
  min-height: var(--tap);
  padding: var(--space-2) var(--space-4);
  font-weight: 600;
  color: var(--color-ink-muted);
  background: transparent;
  border: 0;
  border-bottom: 3px solid transparent;
  white-space: nowrap;
  cursor: pointer;
}

.tabs__tab[aria-selected='true'] {
  color: var(--color-action-text);
  border-bottom-color: var(--color-action-text);
}
</style>
