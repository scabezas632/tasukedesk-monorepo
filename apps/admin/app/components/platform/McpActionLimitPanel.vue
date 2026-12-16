<script setup lang="ts">
import { ref, watch } from 'vue';
import type { McpActionLimit } from '@tasuke/sdk';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import { isActionLimit } from '../../utils/mcp-actions';
import { DEFAULT_ACTION_LIMIT_PER_HOUR, MAX_ACTION_LIMIT_PER_HOUR, MIN_ACTION_LIMIT_PER_HOUR } from '../../../shared/utils/mcp-action-limit';

/**
 * ADR-0156 §10 (presentational): the modifications per agent per hour the AI assistants may make together (editing, notes, escalating, Linear issues), a whole number
 * from 1 to 500, apart from the reply limit. `limit` is what the API reports (60 while the organization never set it). A value outside the range is said under the field and never emitted; the API checks it again. The page owns the call.
 */
const props = defineProps<{ limit: McpActionLimit; busy: boolean }>();
const emit = defineEmits<{ save: [perHour: number] }>();
const { t } = useI18n();

const value = ref(String(props.limit.perHour));
const error = ref<string>();
// What the API reports replaces what was typed: after a save, or after a read again.
watch(
  () => props.limit.perHour,
  (perHour) => {
    value.value = String(perHour);
    error.value = undefined;
  },
);

function save(): void {
  const text = value.value.trim();
  const perHour = text === '' ? Number.NaN : Number(text);
  if (!isActionLimit(perHour)) {
    error.value = t('aiAssistants.actions.actionLimit.error', { min: MIN_ACTION_LIMIT_PER_HOUR, max: MAX_ACTION_LIMIT_PER_HOUR });
    return;
  }
  error.value = undefined;
  emit('save', perHour);
}
</script>

<template>
  <section
    class="limit cfg-card"
    aria-labelledby="mcp-action-limit-title"
    data-part="mcp-action-limit"
  >
    <h2
      id="mcp-action-limit-title"
      class="limit__title"
    >
      {{ t('aiAssistants.actions.actionLimit.title') }}
    </h2>
    <form
      class="limit__form"
      novalidate
      @submit.prevent="save"
    >
      <UiInput
        v-model="value"
        data-part="mcp-action-limit-input"
        type="number"
        :label="t('aiAssistants.actions.actionLimit.label')"
        :hint="t('aiAssistants.actions.actionLimit.hint', { min: MIN_ACTION_LIMIT_PER_HOUR, max: MAX_ACTION_LIMIT_PER_HOUR, default: DEFAULT_ACTION_LIMIT_PER_HOUR })"
        :error="error"
        :control-attrs="{ min: String(MIN_ACTION_LIMIT_PER_HOUR), max: String(MAX_ACTION_LIMIT_PER_HOUR), step: '1', inputmode: 'numeric' }"
      />
      <UiButton
        type="submit"
        data-part="mcp-action-limit-save"
        :busy="busy"
        :disabled="busy"
      >
        {{ t('aiAssistants.actions.actionLimit.save') }}
      </UiButton>
    </form>
  </section>
</template>

<style scoped>
.limit {
  display: grid;
  gap: var(--space-3);
  margin-block-start: var(--space-4);
}

.limit__title {
  margin: 0;
  font-size: var(--text-lg);
}

.limit__form {
  display: grid;
  gap: var(--space-3);
  justify-items: start;
}
</style>
