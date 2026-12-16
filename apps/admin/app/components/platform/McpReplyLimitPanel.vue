<script setup lang="ts">
import { ref, watch } from 'vue';
import type { McpReplyLimit } from '@tasuke/sdk';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import { isReplyLimit } from '../../utils/mcp-actions';
import { DEFAULT_REPLY_LIMIT_PER_HOUR, MAX_REPLY_LIMIT_PER_HOUR, MIN_REPLY_LIMIT_PER_HOUR } from '../../../shared/utils/mcp-reply-limit';

/**
 * ADR-0153 §7 (presentational): the replies per agent per hour the AI assistants may send together, a whole number from 1 to 100. `limit` is what the API reports (20
 * while the organization never set it). A value outside the range is said under the field and never emitted; the API checks it again. The page owns the call.
 */
const props = defineProps<{ limit: McpReplyLimit; busy: boolean }>();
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
  if (!isReplyLimit(perHour)) {
    error.value = t('aiAssistants.actions.limit.error', { min: MIN_REPLY_LIMIT_PER_HOUR, max: MAX_REPLY_LIMIT_PER_HOUR });
    return;
  }
  error.value = undefined;
  emit('save', perHour);
}
</script>

<template>
  <section
    class="limit cfg-card"
    aria-labelledby="mcp-reply-limit-title"
    data-part="mcp-reply-limit"
  >
    <h2
      id="mcp-reply-limit-title"
      class="limit__title"
    >
      {{ t('aiAssistants.actions.limit.title') }}
    </h2>
    <form
      class="limit__form"
      novalidate
      @submit.prevent="save"
    >
      <UiInput
        v-model="value"
        data-part="mcp-reply-limit-input"
        type="number"
        :label="t('aiAssistants.actions.limit.label')"
        :hint="t('aiAssistants.actions.limit.hint', { min: MIN_REPLY_LIMIT_PER_HOUR, max: MAX_REPLY_LIMIT_PER_HOUR, default: DEFAULT_REPLY_LIMIT_PER_HOUR })"
        :error="error"
        :control-attrs="{ min: String(MIN_REPLY_LIMIT_PER_HOUR), max: String(MAX_REPLY_LIMIT_PER_HOUR), step: '1', inputmode: 'numeric' }"
      />
      <UiButton
        type="submit"
        data-part="mcp-reply-limit-save"
        :busy="busy"
        :disabled="busy"
      >
        {{ t('aiAssistants.actions.limit.save') }}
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
