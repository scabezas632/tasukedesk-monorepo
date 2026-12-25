<script setup lang="ts">
import { nextTick, ref, useTemplateRef, watch } from 'vue';
import type { IssuedCertificate } from '@tasuke/sdk';
import { annulCertificate, MAX_ANNULMENT_REASON } from '../../utils/certificates';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiInput from '../ui/UiInput.vue';

/**
 * ADR-0170 §7, §9: annulling the certificate of somebody, for good and with a reason that only the team reads. It is open while there is one (`of`). Somebody else may have annulled it, or
 * erased it, since the list was read: then the list is `outdated`.
 */
const props = defineProps<{ of?: { id: string; name: string } | undefined }>();
const emit = defineEmits<{ annulled: [certificate: IssuedCertificate]; outdated: []; close: [] }>();
const { t } = useI18n();
const api = useApi();
const field = useTemplateRef<{ control: HTMLElement | null }>('field');

const reason = ref('');
/** What is wrong with the reason, and the refusal of anything else. */
const [fault, refusal] = [ref<string>(), ref<string>()];
const busy = ref(false);
watch(
  () => props.of?.id,
  () => {
    reason.value = '';
    [fault.value, refusal.value] = [undefined, undefined];
    busy.value = false;
  },
);

function mark(found: string): void {
  fault.value = found;
  void nextTick(() => field.value?.control?.focus());
}
async function annul(): Promise<void> {
  const id = props.of?.id;
  if (id === undefined) return;
  const written = reason.value.trim();
  [fault.value, refusal.value] = [undefined, undefined];
  if (written === '') {
    mark('REQUIRED');
    return;
  }
  busy.value = true;
  const outcome = await annulCertificate((url, options) => api(url, options as Parameters<typeof api>[1]), id, written);
  if (outcome.ok) {
    emit('annulled', outcome);
    return;
  }
  if (outcome.code === 'CERTIFICATE_ANNULLED' || outcome.code === 'CERTIFICATE_NOT_FOUND') emit('outdated');
  if (props.of?.id !== id) return; // it was closed, or it asks about another one by now
  busy.value = false;
  if (outcome.field === 'reason') mark(outcome.reason ?? 'INVALID');
  else refusal.value = outcome.code;
}
</script>

<template>
  <ConfigDialog
    :open="of !== undefined"
    :title="t('dojo.completers.certificate.annulOf', { name: of?.name ?? '' })"
    :submit-label="t('dojo.completers.certificate.dialog.submit')"
    :busy="busy"
    :error="refusal"
    @submit="annul"
    @close="emit('close')"
  >
    <p class="annulment__text">
      {{ t('dojo.completers.certificate.dialog.text') }}
    </p>
    <!-- One line for the API: a line break typed or pasted is a space. -->
    <UiInput
      ref="field"
      :model-value="reason"
      :label="t('dojo.completers.certificate.dialog.reason')"
      :hint="t('dojo.completers.certificate.dialog.reasonHint')"
      :error="fault && t(`dojo.article.reasons.${fault}`)"
      :maxlength="MAX_ANNULMENT_REASON"
      :rows="2"
      multiline
      required
      data-part="annulment-reason"
      @update:model-value="reason = $event.replace(/[\r\n]+/g, ' ')"
    />
  </ConfigDialog>
</template>

<style scoped>
.annulment__text {
  max-width: 65ch;
  margin: 0;
}
</style>
