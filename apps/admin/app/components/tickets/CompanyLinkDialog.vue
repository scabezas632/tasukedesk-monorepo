<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Company } from '@tasuke/sdk';
import { sortedCompanies } from '../../utils/companies';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * Links the customer of the open ticket to a company of the registry, or takes them out of theirs ("no company"). It only asks: the page sends the request, and when the API refuses its
 * code is said here, next to the choice, which is kept. Choosing what the customer already has just closes it.
 *
 * ADR-0041: the link changes THIS ticket. When the customer has other open tickets (`otherOpenCount`, read by the page when the dialog opens) it says how many and offers, UNCHECKED and
 * only while a company is being chosen, to link those tickets too; nothing is asked when there are none. Unlinking changes this ticket only, and the dialog says so.
 */
const props = defineProps<{
  open: boolean;
  contactName: string;
  currentCompanyId: string | null;
  companies: readonly Company[];
  busy: boolean;
  error?: string;
  /** How many other open tickets the customer has; `undefined` while it is not known. */
  otherOpenCount?: number;
  /** The count could not be read: the dialog says so and offers nothing about the others. */
  otherOpenCountFailed?: boolean;
}>();
const emit = defineEmits<{ submit: [companyId: string | null, includeOtherOpenTickets: boolean]; close: [] }>();
const { t } = useI18n();

const choice = ref('');
const includeOthers = ref(false);
watch(
  () => props.open,
  (open) => {
    if (open) {
      choice.value = props.currentCompanyId ?? '';
      includeOthers.value = false;
    }
  },
  { immediate: true },
);
const options = computed(() => sortedCompanies(props.companies).map((company) => ({ value: company.id, label: company.name })));

/** A change is pending: something else than what the customer has now is chosen. */
const changing = computed(() => (choice.value === '' ? null : choice.value) !== props.currentCompanyId);
const unlinking = computed(() => changing.value && choice.value === '');
const others = computed(() => (props.otherOpenCount !== undefined && props.otherOpenCount > 0 && changing.value ? props.otherOpenCount : 0));
const offersOthers = computed(() => others.value > 0 && !unlinking.value);
const chosenName = computed(() => options.value.find((option) => option.value === choice.value)?.label ?? '');

function submit(): void {
  const next = choice.value === '' ? null : choice.value;
  if (next === props.currentCompanyId) return void emit('close');
  emit('submit', next, offersOthers.value && includeOthers.value);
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
    <p
      v-if="others > 0"
      class="cfg-muted"
      data-part="other-open"
    >
      {{ t('tickets.company.otherOpen', { name: contactName, count: others }, others) }}
      <span v-if="unlinking">{{ t('tickets.company.unlinkOnlyThis') }}</span>
    </p>
    <UiCheckbox
      v-if="offersOthers"
      v-model="includeOthers"
      :label="t('tickets.company.alsoLink', { company: chosenName }, others)"
    />
    <p
      v-if="otherOpenCountFailed && changing"
      class="cfg-muted"
      data-part="other-open-failed"
    >
      {{ t('tickets.company.countFailed') }}
    </p>
    <p class="cfg-muted">
      {{ t('tickets.company.hint') }}
    </p>
  </ConfigDialog>
</template>
