<script setup lang="ts">
import { ref, watch } from 'vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import McpContentWarning from './McpContentWarning.vue';
import { aiAssistantText } from '../../utils/ai-assistants';
import { contentKindsFor, contentOf } from '../../utils/mcp-content';
import type { McpContentFlags, McpContentKind } from '../../utils/mcp-content';

/**
 * ADR-0104 §7, §8 (presentational): the kinds of ticket content an enabled assistant may receive (five, four for Slackbot: ADR-0157 §1), each one off until the organization's administrator turns
 * it on. Checking a kind opens its third-party warning and only «Aceptar y habilitar» emits `change(kind, true)`; unchecking emits `change(kind, false)` at once
 * (cutting data that leaves never asks). `permissions` is what is saved; the page owns the call and passes the answer back.
 */
const props = defineProps<{ client: string; permissions: Partial<McpContentFlags>; busy: boolean }>();
const emit = defineEmits<{ change: [kind: McpContentKind, value: boolean] }>();
const { t, te } = useI18n();

/** The kind whose warning is open: its box reads checked, nothing changes until it is accepted. */
const pending = ref<McpContentKind>();
/** Redraws the boxes after a choice, so they show what is saved, not the click. */
const redraw = ref(0);
const saved = (kind: McpContentKind): boolean => contentOf(props.permissions)[kind];

// A saved change closes the warning of its own kind only: saving another kind meanwhile leaves the open one as it was.
watch(
  () => contentOf(props.permissions),
  (now, before) => {
    if (pending.value !== undefined && now[pending.value] !== before[pending.value]) pending.value = undefined;
  },
);

function choose(kind: McpContentKind, value: boolean): void {
  redraw.value += 1;
  if (value) pending.value = saved(kind) ? undefined : kind;
  else if (pending.value === kind) pending.value = undefined;
  else emit('change', kind, false);
}
</script>

<template>
  <section
    class="content"
    aria-labelledby="assistant-content-title"
    data-part="assistant-content"
  >
    <h3
      id="assistant-content-title"
      class="content__title"
    >
      {{ t('aiAssistants.content.title') }}
    </h3>
    <p class="content__line">
      {{ t('aiAssistants.content.description', { client: aiAssistantText(t, te, client, 'name') }) }}
    </p>
    <div
      v-for="kind in contentKindsFor(client)"
      :key="kind"
      class="content__kind"
      :data-kind="kind"
    >
      <UiCheckbox
        :key="`${kind}-${redraw}`"
        :data-part="`assistant-content-${kind}`"
        :label="t(`aiAssistants.content.kinds.${kind}.label`)"
        :model-value="saved(kind) || pending === kind"
        :disabled="busy"
        @update:model-value="(value) => choose(kind, value)"
      />
      <p class="content__hint">
        {{ t(`aiAssistants.content.kinds.${kind}.hint`) }}
      </p>
      <McpContentWarning
        v-if="pending === kind"
        :kind="kind"
        :clients="[client]"
        :busy="busy"
        @accept="emit('change', kind, true)"
        @cancel="pending = undefined"
      />
    </div>
  </section>
</template>

<style scoped>
.content {
  display: grid;
  gap: var(--space-3);
  width: 100%;
}

.content__title {
  margin: 0;
  font-size: var(--text-md);
}

.content__line,
.content__hint {
  margin: 0;
  color: var(--color-ink-muted);
}

.content__kind {
  display: grid;
  gap: var(--space-1);
}
</style>
