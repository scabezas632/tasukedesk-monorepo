<script setup lang="ts">
import { useId } from 'vue';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';

/**
 * The dialog of a configuration form: the fields go in the default slot, the footer carries Cancel and the submit button (which belongs to the form by its id, because the dialog puts the
 * footer outside the body). While the request is on its way it does not submit again; when the API refuses, its code is said in words next to the fields and the dialog stays open with
 * what was typed.
 */
const props = withDefaults(defineProps<{ open: boolean; title: string; submitLabel: string; busy?: boolean; disabled?: boolean; error?: string }>(), { busy: false, disabled: false, error: undefined });
const emit = defineEmits<{ submit: []; close: [] }>();
const { t, te } = useI18n();
const formId = useId();

function submit(): void {
  if (props.busy || props.disabled) return;
  emit('submit');
}
</script>

<template>
  <UiDialog
    :open="open"
    :title="title"
    @close="emit('close')"
  >
    <form
      :id="formId"
      class="cfg-form"
      novalidate
      @submit.prevent="submit"
    >
      <slot />
      <p
        v-if="error"
        class="cfg-form__error"
        role="alert"
        data-part="error"
      >
        {{ t(problemMessageKey(error, (key) => te(key))) }}
      </p>
    </form>
    <template #footer>
      <UiButton
        variant="quiet"
        data-part="cancel"
        @click="emit('close')"
      >
        {{ t('common.cancel') }}
      </UiButton>
      <UiButton
        type="submit"
        data-part="submit"
        :form="formId"
        :busy="busy"
        :disabled="disabled"
      >
        {{ submitLabel }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.cfg-form {
  display: grid;
  gap: var(--space-4);
}

/* A refusal: the red error ground and words, never color alone. */
.cfg-form__error {
  padding: var(--space-2) var(--space-3);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
  font-weight: 600;
}
</style>
