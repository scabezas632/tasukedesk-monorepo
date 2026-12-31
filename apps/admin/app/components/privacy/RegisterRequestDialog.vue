<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import type { OpenPersonalDataRequestRequest } from '@tasuke/sdk';
import { dayOf } from '../../utils/date-range';
import { displayTimeZone } from '../../utils/format';
import { IDENTITY_CHECKS, REQUEST_KINDS } from '../../utils/privacy-requests';
import type { RequestKind } from '../../utils/privacy-requests';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * ADR-0191 §1: writes down what a person asked, by whatever means. What the API refuses of one field is said at it, and what was typed stays; the name and the address live only here
 * until they are sent, in the body.
 */
export type RegisterOutcome = { readonly ok: true } | { readonly ok: false; readonly code: string; readonly field?: string | undefined };
const props = defineProps<{ open: boolean; now: number; submit: (body: OpenPersonalDataRequestRequest) => Promise<RegisterOutcome> }>();
const emit = defineEmits<{ close: [] }>();
const { t, te } = useI18n();

const today = computed(() => dayOf(props.now, displayTimeZone()));
const empty = () => ({ kind: '' as RequestKind | '', email: '', name: '', askedOn: today.value, identityCheck: '', ticketNumber: '' });
const draft = reactive(empty());
const busy = ref(false);
const refused = ref<{ code: string; field?: string | undefined }>();
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    Object.assign(draft, empty());
    refused.value = undefined;
  },
);

const optionsOf = (values: readonly string[], prefix: string) => values.map((value) => ({ value, label: t(`${prefix}.${value}`) }));
const kinds = computed(() => optionsOf(REQUEST_KINDS, 'privacy.kindOptions'));
const checks = computed(() => optionsOf(IDENTITY_CHECKS, 'privacy.identity'));
const kindHint = computed(() => (te(`privacy.opened.kindHint.${draft.kind}`) ? t(`privacy.opened.kindHint.${draft.kind}`) : undefined));
const complete = computed(() => draft.kind !== '' && draft.email.trim() !== '' && draft.askedOn !== '');
const errorOf = (field: string): string | undefined => (refused.value?.field === field ? t(`privacy.fieldErrors.${field}`) : undefined);
const general = computed(() => (refused.value !== undefined && !te(`privacy.fieldErrors.${refused.value.field}`) ? refused.value.code : undefined));

async function send(): Promise<void> {
  const { kind, identityCheck } = draft;
  if (kind === '') return;
  const [name, ticketNumber] = [draft.name.trim(), draft.ticketNumber.trim().toUpperCase()];
  busy.value = true;
  const outcome = await props.submit({
    kind,
    email: draft.email.trim(),
    ...(name === '' ? {} : { name }),
    askedOn: draft.askedOn,
    ...(identityCheck === '' ? {} : { identityCheck: identityCheck as (typeof IDENTITY_CHECKS)[number] }),
    ...(ticketNumber === '' ? {} : { ticketNumber }),
  });
  busy.value = false;
  refused.value = outcome.ok ? undefined : outcome;
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('privacy.register')"
    :submit-label="t('privacy.opened.submit')"
    :busy="busy"
    :disabled="!complete"
    :error="general"
    @submit="send"
    @close="emit('close')"
  >
    <UiSelect
      :model-value="draft.kind"
      :label="t('privacy.opened.kind')"
      :placeholder="t('privacy.opened.choose')"
      :options="kinds"
      :hint="kindHint"
      @update:model-value="(kind) => (draft.kind = kind as RequestKind)"
    />
    <UiInput
      v-model="draft.email"
      type="email"
      required
      :label="t('privacy.opened.email')"
      :maxlength="254"
      :error="errorOf('email')"
    />
    <UiInput
      v-model="draft.name"
      :label="t('privacy.opened.name')"
      :maxlength="200"
      :error="errorOf('name')"
    />
    <UiInput
      v-model="draft.askedOn"
      type="date"
      required
      :label="t('privacy.opened.askedOn')"
      :hint="t('privacy.opened.askedOnHint')"
      :control-attrs="{ max: today }"
      :error="errorOf('askedOn')"
    />
    <UiSelect
      v-model="draft.identityCheck"
      :label="t('privacy.opened.identity')"
      :placeholder="t('privacy.opened.identityLater')"
      :options="checks"
    />
    <UiInput
      v-model="draft.ticketNumber"
      :label="t('privacy.opened.ticket')"
      :hint="t('privacy.opened.ticketHint')"
      :maxlength="20"
      :error="errorOf('ticketNumber')"
    />
  </ConfigDialog>
</template>
