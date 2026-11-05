<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { agentMark, priorityMark, statusMark } from '../../utils/select-marks';
import type { SelectMark } from '../../utils/select-marks';
import { isConfirmation } from '../../utils/ticket-bulk-actions';
import type { BulkActionType, BulkChoice } from '../../utils/ticket-bulk-actions';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The confirmation of a bulk action (ADR-0084 §6): the value of the action (`choices`; «Restaurar» takes none), the summary of what it will do («Vas a cambiar 37 tickets: Estado →
 * Resuelto»), that it cannot be undone, and a field where the agent types the word of the panel's language («confirmar», «confirm»; any case, spaces around it ignored). Apply is
 * pressable only with a value and the word. It only asks: `apply` gives the value and its words, and the page runs the action. It starts over every time it opens.
 */
const props = defineProps<{ open: boolean; type: BulkActionType; choices: readonly BulkChoice[]; count: number }>();
const emit = defineEmits<{ apply: [value: string, label: string]; close: [] }>();
const { t } = useI18n();

const value = ref('');
const typed = ref('');
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    value.value = '';
    typed.value = '';
  },
  { immediate: true },
);

/** A person's mark comes from a name, and a choice only has its words: «Asignarme» is no name and goes without, «Sin asignar» is nobody. */
function markOf(choice: BulkChoice): SelectMark | undefined {
  if (props.type === 'SET_PRIORITY') return priorityMark(choice.value);
  if (props.type === 'SET_STATUS_CATEGORY') return statusMark(choice.value);
  if (props.type !== 'ASSIGN' || choice.label === t('inbox.assign.me')) return undefined;
  return agentMark(choice.label === t('inbox.row.unassigned') ? undefined : choice.label);
}
const options = computed(() => props.choices.map((choice) => ({ ...choice, mark: markOf(choice) })));

const needsValue = computed(() => props.type !== 'RESTORE');
const label = computed(() => props.choices.find((choice) => choice.value === value.value)?.label ?? '');
const actionName = computed(() => t(`inbox.bulk.action.${props.type}`));
const summary = computed(() =>
  needsValue.value
    ? t('inbox.bulk.summary', { n: props.count, action: actionName.value, value: label.value === '' ? t('inbox.bulk.noValue') : label.value }, props.count)
    : t('inbox.bulk.summaryRestore', { n: props.count }, props.count),
);
const word = computed(() => t('inbox.bulk.confirmWord'));
const ready = computed(() => (!needsValue.value || label.value !== '') && isConfirmation(typed.value, word.value));

function submit(): void {
  if (!ready.value) return;
  emit('apply', value.value, label.value);
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('inbox.bulk.title', { action: actionName })"
    :submit-label="t('inbox.bulk.apply')"
    :disabled="!ready"
    @submit="submit"
    @close="emit('close')"
  >
    <p
      v-if="type === 'SET_STATUS_CATEGORY'"
      class="cfg-muted"
    >
      {{ t('inbox.bulk.statusHint') }}
    </p>
    <p
      v-if="type === 'RELATE'"
      class="cfg-muted"
    >
      {{ t('inbox.bulk.relateHint') }}
    </p>
    <UiSelect
      v-if="needsValue"
      v-model="value"
      :label="t(`inbox.bulk.field.${type}`)"
      :placeholder="t('inbox.bulk.choose')"
      :options="options"
    />
    <p
      class="bulk-summary"
      data-part="bulk-summary"
      aria-live="polite"
    >
      {{ summary }}
    </p>
    <p class="cfg-muted">
      {{ t('inbox.bulk.noUndo') }}
    </p>
    <div data-part="bulk-confirm">
      <UiInput
        v-model="typed"
        :label="t('inbox.bulk.confirmLabel', { word })"
      />
    </div>
  </ConfigDialog>
</template>

<style scoped>
.bulk-summary {
  margin: 0;
  font-weight: 700;
}
</style>
