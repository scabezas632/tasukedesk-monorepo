<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Company } from '@tasuke/sdk';
import { sortedCompanies } from '../../utils/companies';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * Links the customer of the open ticket to a company of the registry, or takes them out of theirs ("no company"). It only asks: the page sends the request, and when the API refuses its
 * code is said here, next to the choice, which is kept. Choosing what the customer already has just closes it.
 */
const props = defineProps<{ open: boolean; contactName: string; currentCompanyId: string | null; companies: readonly Company[]; busy: boolean; error?: string }>();
const emit = defineEmits<{ submit: [companyId: string | null]; close: [] }>();
const { t } = useI18n();

const choice = ref('');
watch(
  () => props.open,
  (open) => {
    if (open) choice.value = props.currentCompanyId ?? '';
  },
  { immediate: true },
);
const options = computed(() => sortedCompanies(props.companies).map((company) => ({ value: company.id, label: company.name })));

function submit(): void {
  const next = choice.value === '' ? null : choice.value;
  if (next === props.currentCompanyId) return void emit('close');
  emit('submit', next);
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('tickets.company.title', { name: contactName })"
    :submit-label="t('tickets.company.submit')"
    :busy="busy"
    :error="error"
    @submit="submit"
    @close="emit('close')"
  >
    <UiSelect
      v-model="choice"
      :label="t('tickets.company.label')"
      :placeholder="t('tickets.company.none')"
      :options="options"
    />
    <p class="cfg-muted">
      {{ t('tickets.company.hint') }}
    </p>
  </ConfigDialog>
</template>
