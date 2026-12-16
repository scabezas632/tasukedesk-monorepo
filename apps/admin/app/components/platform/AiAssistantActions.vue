<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import McpActionNotice from './McpActionNotice.vue';
import { aiAssistantText } from '../../utils/ai-assistants';
import { mcpActionOf, actionPartOf, canActFrom, MCP_ACTIONS } from '../../utils/mcp-actions';
import type { McpAction } from '../../utils/mcp-actions';

/**
 * ADR-0153 §5, §8 and ADR-0156 §8, §12 (presentational): the actions an enabled assistant may take, a block apart from the content it may read: replying to the customers
 * in the agent's name and the four groups of ADR-0156 (edit the tickets, internal notes, escalate, the Linear issue), each off until the organization's administrator
 * turns it on. Checking one opens its third-party notice and only «Aceptar y habilitar» emits `change(action, true)`; unchecking emits `change(action, false)` at once.
 * While one is on its notice stays. Slackbot has no such block (ADR-0153 §6, ADR-0156 §9). `permissions` is what is saved; the page owns the call.
 */
const props = defineProps<{ client: string; permissions: Partial<Record<McpAction, boolean>>; busy: boolean }>();
const emit = defineEmits<{ change: [action: McpAction, value: boolean] }>();
const { t, te } = useI18n();

const idBase = useId();
const hintId = (action: McpAction): string => `${idBase}-${action}-hint`;
const saved = (action: McpAction): boolean => mcpActionOf(props.permissions, action);
const provider = computed(() => aiAssistantText(t, te, props.client, 'provider'));
/** The notice of an action is open, and nothing of it is saved, until it is accepted. */
const pending = ref<Partial<Record<McpAction, boolean>>>({});
/** Redraws the box of an action after a choice, so it shows what is saved, not the click. */
const redraw = ref<Partial<Record<McpAction, number>>>({});

// A saved change closes the notice of that action only: the notice another action has open stays open.
watch(
  () => MCP_ACTIONS.map((action) => saved(action)),
  (now, before) => {
    for (const [index, action] of MCP_ACTIONS.entries()) {
      if (now[index] !== before[index] && pending.value[action] !== undefined) pending.value = { ...pending.value, [action]: false };
    }
  },
);

function choose(action: McpAction, value: boolean): void {
  redraw.value = { ...redraw.value, [action]: (redraw.value[action] ?? 0) + 1 };
  if (value) pending.value = { ...pending.value, [action]: !saved(action) };
  else if (pending.value[action] === true) pending.value = { ...pending.value, [action]: false };
  else emit('change', action, false);
}
</script>

<template>
  <section
    v-if="canActFrom(client)"
    class="actions"
    aria-labelledby="assistant-actions-title"
    data-part="assistant-actions"
  >
    <h3
      id="assistant-actions-title"
      class="actions__title"
    >
      {{ t('aiAssistants.actions.title') }}
    </h3>
    <template
      v-for="action in MCP_ACTIONS"
      :key="action"
    >
      <div
        class="actions__action"
        role="group"
        :aria-describedby="hintId(action)"
        data-part="assistant-action"
      >
        <UiCheckbox
          :key="`${action}-${redraw[action] ?? 0}`"
          :data-part="`assistant-action-${actionPartOf(action)}`"
          :label="t(`aiAssistants.actions.${action}`)"
          :model-value="saved(action) || pending[action] === true"
          :disabled="busy"
          @update:model-value="(value) => choose(action, value)"
        />
        <p
          :id="hintId(action)"
          class="actions__hint"
        >
          {{ t(`aiAssistants.actions.${action}Hint`) }}
        </p>
      </div>
      <McpActionNotice
        v-if="pending[action] === true || saved(action)"
        :action="action"
        :provider="provider"
        :confirm="pending[action] === true"
        :busy="busy"
        @accept="emit('change', action, true)"
        @cancel="pending = { ...pending, [action]: false }"
      />
    </template>
  </section>
</template>

<style scoped>
.actions {
  display: grid;
  gap: var(--space-3);
  width: 100%;
}

.actions__title {
  margin: 0;
  font-size: var(--text-md);
}

.actions__action {
  display: grid;
  gap: var(--space-1);
}

.actions__hint {
  margin: 0;
  color: var(--color-ink-muted);
}
</style>
