<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { correctionOf } from '../../utils/privacy-requests';
import type { ContactToCorrect, SubmitPrivacy } from '../../utils/privacy-requests';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiInput from '../ui/UiInput.vue';

/** ADR-0191 §5: the right name and address of one contact. A refusal stays in the dialog, with what was typed. */
const props = defineProps<{ contact: ContactToCorrect | undefined; submit: SubmitPrivacy }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();

const name = ref('');
const email = ref('');
const busy = ref(false);
const error = ref<string>();
watch(
  () => props.contact,
  (contact) => {
    if (contact === undefined) return; // it keeps its words until it is gone
    name.value = contact.displayName;
    email.value = contact.email;
    error.value = undefined;
  },
);
const complete = computed(() => name.value.trim() !== '' && email.value.includes('@'));
async function send(): Promise<void> {
  if (props.contact === undefined) return;
  busy.value = true;
  const outcome = await props.submit(correctionOf(props.contact, { name: name.value, email: email.value }));
  busy.value = false;
  error.value = outcome.ok ? undefined : outcome.code;
  if (outcome.ok) emit('close');
}
</script>

<template>
  <ConfigDialog
    :open="contact !== undefined"
    :title="t('privacy.correct.dialog')"
    :submit-label="t('privacy.correct.action')"
    :busy="busy"
    :disabled="!complete"
    :error="error"
    @submit="send"
    @close="emit('close')"
  >
    <p>{{ t('privacy.correct.dialogText') }}</p>
    <UiInput
      v-model="name"
      required
      :label="t('privacy.correct.name')"
      :maxlength="200"
    />
    <UiInput
      v-model="email"
      required
      type="email"
      :label="t('privacy.correct.email')"
      :maxlength="254"
    />
  </ConfigDialog>
</template>

<style scoped>
p {
  margin: 0;
}
</style>
