<script setup lang="ts">
import { useId } from 'vue';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * The dialog of a configuration form: the fields go in the default slot, the footer carries Cancel and the submit button (which belongs to the form by its id, because the dialog puts the
 * footer outside the body). While the request is on its way it does not submit again; when the API refuses, its code is said in words next to the fields and the dialog stays open with
 * what was typed. The `beside` slot is for another way out of the footer, between the two. A long form is a `sheet`: its buttons stay in sight while the fields scroll.
 */
const props = withDefaults(defineProps<{ open: boolean; title: string; submitLabel: string; busy?: boolean; disabled?: boolean; error?: string; sheet?: boolean }>(), { busy: false, disabled: false, error: undefined, sheet: false });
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
    :sheet="sheet"
    @close="emit('close')"
  >
    <form
      :id="formId"
      class="cfg-form"
      novalidate
      @submit.prevent="submit"
    >
      <slot />
      <UiNotice
        v-if="error"
        tone="error"
        data-part="error"
      >
        {{ t(problemMessageKey(error, (key) => te(key))) }}
      </UiNotice>
    </form>
    <template #footer>
      <UiButton
        variant="quiet"
        data-part="cancel"
        @click="emit('close')"
      >
        {{ t('common.cancel') }}
      </UiButton>
      <slot name="beside" />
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
</style>
