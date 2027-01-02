<script setup lang="ts">
import { ref, watch } from 'vue';
import type { PrivacyOutcome } from '../../utils/privacy-requests';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';

/** ADR-0191 §5: the law asks to tell the person before their data are unfrozen (GDPR, art. 18.3), and Tasuke Desk does not tell them. */
const props = defineProps<{ contactId: string | undefined; submit: (contactId: string) => Promise<PrivacyOutcome> }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();

const told = ref(false);
const busy = ref(false);
const error = ref<string>();
watch(
  () => props.contactId,
  (contactId) => {
    if (contactId === undefined) return;
    told.value = false;
    error.value = undefined;
  },
);
async function send(): Promise<void> {
  if (props.contactId === undefined) return;
  busy.value = true;
  const outcome = await props.submit(props.contactId);
  busy.value = false;
  error.value = outcome.ok ? undefined : outcome.code;
  if (outcome.ok) emit('close');
}
</script>

<template>
  <ConfigDialog
    :open="contactId !== undefined"
    :title="t('privacy.frozen.dialog')"
    :submit-label="t('privacy.frozen.unfreeze')"
    :busy="busy"
    :disabled="!told"
    :error="error"
    @submit="send"
    @close="emit('close')"
  >
    <p>{{ t('privacy.frozen.dialogText') }}</p>
    <UiCheckbox
      v-model="told"
      :label="t('privacy.frozen.told')"
    />
  </ConfigDialog>
</template>

<style scoped>
p {
  margin: 0;
}
</style>
