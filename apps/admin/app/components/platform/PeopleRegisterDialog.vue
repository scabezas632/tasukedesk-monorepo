<script setup lang="ts">
import { ref, watch } from 'vue';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { cleanAgentName, cleanEmail } from '../../utils/platform-admin';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiFieldHelp from '../ui/UiFieldHelp.vue';
import UiInput from '../ui/UiInput.vue';

/** Registering a person: a name and, optionally, an e-mail, which is sent and then forgotten. */
const props = defineProps<{ open: boolean; submit: SubmitAction }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();

const action = useDialogAction(props.submit);
const newName = ref('');
const newEmail = ref('');
const nameError = ref<string>();
const emailError = ref<string>();
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    newName.value = '';
    newEmail.value = '';
    nameError.value = undefined;
    emailError.value = undefined;
    action.reset();
  },
);
async function register(): Promise<void> {
  const name = cleanAgentName(newName.value);
  if (!name.ok) return void (nameError.value = t(name.reason === 'EMPTY' ? 'platform.agents.nameEmpty' : 'platform.agents.nameTooLong'));
  const email = cleanEmail(newEmail.value);
  emailError.value = email.ok ? undefined : t('platform.agents.emailTooLong');
  nameError.value = undefined;
  if (!email.ok) return;
  // The e-mail goes only when it was filled, and is dropped with the dialog: it is never shown again.
  const sent = await action.run({ kind: 'agent.register', displayName: name.value, ...(email.value === undefined ? {} : { email: email.value }) });
  if (sent) {
    newEmail.value = '';
    emit('close');
  }
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('platform.agents.registerTitle')"
    :submit-label="t('platform.agents.registerSubmit')"
    :busy="action.busy.value"
    :error="action.error.value"
    @submit="register"
    @close="emit('close')"
  >
    <UiInput
      v-model="newName"
      :label="t('platform.agents.nameLabel')"
      :maxlength="255"
      required
      :error="nameError"
    />
    <UiInput
      v-model="newEmail"
      data-part="email"
      type="email"
      autocomplete="off"
      :label="t('platform.agents.emailLabel')"
      :maxlength="255"
      :error="emailError"
    >
      <template #help>
        <UiFieldHelp
          :label="t('platform.agents.emailHelpLabel')"
          :text="t('platform.agents.emailHelp')"
        />
      </template>
    </UiInput>
    <p class="cfg-muted">
      {{ t('platform.agents.registerHint') }}
    </p>
  </ConfigDialog>
</template>
