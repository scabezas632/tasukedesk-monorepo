<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import type { TextField } from '../../utils/automation-rule-custom-fields';
import { fillTemplate, insertField } from '../../utils/template-fields';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';

/** The text an action writes. `fields`: the data of the ticket it may name, each put in by a button instead of typed. `preview`: it goes to the customer, so it is shown as they get it, with an example. */
const props = defineProps<{ label: string; hint?: string; error?: string; fields: readonly TextField[]; preview?: boolean }>();
const text = defineModel<string>({ required: true });
const { t } = useI18n();
const fieldsId = useId();
const input = useTemplateRef<{ control: HTMLTextAreaElement | null }>('input');
/** Where the cursor was when the text lost the focus, as it does on the way to a button; nowhere before the first time. */
const caret = ref<number>();

async function insert(name: string): Promise<void> {
  const next = insertField(text.value, name, caret.value);
  text.value = next.text;
  caret.value = next.caret;
  await nextTick();
  input.value?.control?.focus();
  input.value?.control?.setSelectionRange(next.caret, next.caret);
}

const shown = computed(() => (text.value.trim() === '' ? '' : fillTemplate(text.value.trim(), Object.fromEntries(props.fields.map(({ name, sample }) => [name, sample])))));
</script>

<template>
  <UiInput
    ref="input"
    v-model="text"
    :label="label"
    :hint="hint"
    :error="error"
    multiline
    :rows="5"
    @focusout="caret = input?.control?.selectionStart"
  />
  <div
    v-if="fields.length > 0"
    role="group"
    :aria-labelledby="fieldsId"
    data-part="text-fields"
  >
    <p
      :id="fieldsId"
      class="text__title"
    >
      {{ t('config.automations.text.insert') }}
    </p>
    <div class="text__fields">
      <UiButton
        v-for="field in fields"
        :key="field.name"
        variant="secondary"
        @click="insert(field.name)"
      >
        {{ field.label }}
      </UiButton>
    </div>
  </div>
  <figure
    v-if="preview"
    class="text__preview"
    data-part="text-preview"
  >
    <figcaption class="text__title">{{ t('config.automations.text.preview') }}</figcaption>
    <p :class="{ 'text__preview-empty': shown === '' }">{{ shown === '' ? t('config.automations.text.previewEmpty') : shown }}</p>
  </figure>
</template>

<style scoped>
.text__title {
  margin: 0 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
}
.text__fields {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.text__preview {
  margin: 0;
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-sm);
}
.text__preview p {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.text__preview .text__preview-empty {
  color: var(--color-ink-muted);
}
</style>
