<script setup lang="ts">
import { computed } from 'vue';

/**
 * The conversations of a ticket as tabs (ADR-0110 §5): «Cliente» and one per request to another product, named by its ticket number (`number`, the title face) and, when it waits
 * on this side, the word «Espera» on the warning ground, never colour alone. WAI-ARIA tabs with automatic activation: the arrows move the selection and the focus (wrapping), Home
 * and End jump, and only the selected tab is in the tab order. Each tab is `<base>-tab-<id>` and controls `<base>-panel-<id>`, which the parent renders.
 */
export interface ConversationTab {
  readonly id: string;
  readonly label: string;
  readonly number?: boolean;
  readonly waiting?: boolean;
}
const props = defineProps<{ tabs: readonly ConversationTab[]; modelValue: string; label: string; base: string }>();
const emit = defineEmits<{ 'update:modelValue': [id: string] }>();
const { t } = useI18n();

const tabbable = computed(() => (props.tabs.some((tab) => tab.id === props.modelValue) ? props.modelValue : props.tabs[0]?.id));

function onKey(event: KeyboardEvent, index: number): void {
  const last = props.tabs.length - 1;
  const target = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[event.key];
  if (target === undefined) return;
  event.preventDefault();
  const next = props.tabs[target];
  if (next === undefined) return;
  emit('update:modelValue', next.id);
  document.getElementById(`${props.base}-tab-${next.id}`)?.focus();
}
</script>

<template>
  <div
    class="conversations"
    role="tablist"
    :aria-label="label"
    data-part="conversation-tabs"
  >
    <button
      v-for="(tab, index) in tabs"
      :id="`${base}-tab-${tab.id}`"
      :key="tab.id"
      class="conversations__tab"
      type="button"
      role="tab"
      :aria-selected="tab.id === modelValue ? 'true' : 'false'"
      :aria-controls="`${base}-panel-${tab.id}`"
      :tabindex="tab.id === tabbable ? 0 : -1"
      :data-tab="tab.id"
      @click="emit('update:modelValue', tab.id)"
      @keydown="onKey($event, index)"
    >
      <span :class="{ conversations__number: tab.number }">{{ tab.label }}</span>
      <template v-if="tab.waiting">
        {{ ' ' }}<span
          class="conversations__waiting"
          data-part="tab-waiting"
        >{{ t('internalRequests.tabs.waiting') }}</span>
      </template>
    </button>
  </div>
</template>

<style scoped>
.conversations {
  display: flex;
  gap: var(--space-1);
  padding-inline: var(--space-2);
  overflow-x: auto;
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

/* As the pressed tool of the composer: the selected wash, the ink and a 2 px bar of the action text under it; never bolder, never wider. */
.conversations__tab {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
  white-space: nowrap;
  background: transparent;
  border: 0;
  border-bottom: 2px solid transparent;
  cursor: pointer;
}

.conversations__tab:hover {
  background: var(--color-surface-sunken);
}

.conversations__tab[aria-selected='true'] {
  color: var(--color-ink);
  background: var(--color-selected);
  border-bottom-color: var(--color-action-text);
}

.conversations__tab:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.conversations__number {
  font-family: var(--font-title);
  font-weight: 800;
}

/* Waiting on this side: the warning ground and edge with the word in the normal ink. */
.conversations__waiting {
  padding: 0 var(--space-1);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-ink);
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-sm);
}
</style>
