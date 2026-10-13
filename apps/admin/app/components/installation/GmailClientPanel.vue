<script setup lang="ts">
import { ref, watch } from 'vue';
import type { GmailClient } from '@tasuke/sdk';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiInput from '../ui/UiInput.vue';
import InstallationCopyField from './InstallationCopyField.vue';

/**
 * ADR-0052 §5, the Gmail OAuth client of a self-hosted installation (presentational): where it comes from and its id (never its secret), the redirect URI to authorize,
 * the Google Cloud steps and, unless `GMAIL_OAUTH_*` provide it (read-only then), a form to save it. A new client id disconnects the connected mailboxes: the form says so
 * and asks before it emits; a new secret of the same client does not. The parent sends the save and reads the client again.
 */
const props = withDefaults(defineProps<{ client: GmailClient; busy?: boolean }>(), { busy: false });
const emit = defineEmits<{ save: [value: { clientId: string; clientSecret: string }] }>();
const { t } = useI18n();

const clientId = ref(props.client.clientId ?? '');
const clientSecret = ref('');
watch(
  () => props.client.clientId,
  (id) => {
    clientId.value = id ?? '';
    clientSecret.value = '';
  },
);
const confirming = ref(false);
const steps = ['enableApi', 'consent', 'client', 'configure'] as const;

/** Sends the client and forgets the secret at once: it is never kept in the form, whatever the answer (a failed save is typed again). */
function send(): void {
  const value = { clientId: clientId.value.trim(), clientSecret: clientSecret.value };
  clientSecret.value = '';
  emit('save', value);
}
function submit(): void {
  if (clientId.value.trim() === '' || clientSecret.value === '') return;
  if (props.client.connectedMailboxes > 0 && props.client.clientId !== null && props.client.clientId !== clientId.value.trim()) {
    confirming.value = true;
    return;
  }
  send();
}
function confirm(): void {
  confirming.value = false;
  send();
}
function cancel(): void {
  confirming.value = false;
  clientSecret.value = '';
}
</script>

<template>
  <section
    class="gmail"
    aria-labelledby="install-gmail"
    data-part="gmail"
  >
    <h2 id="install-gmail">
      {{ t('installation.gmail.title') }}
    </h2>
    <p v-if="client.source === 'ENVIRONMENT'">
      {{ t('installation.gmail.environment') }}
    </p>
    <p v-else-if="client.source === 'INSTALLATION'">
      {{ t('installation.gmail.saved') }}
    </p>
    <p v-else>
      {{ t('installation.gmail.none') }}
    </p>
    <dl
      v-if="client.clientId !== null"
      class="gmail__facts"
    >
      <dt>{{ t('installation.gmail.clientId') }}</dt>
      <dd data-part="gmail-client-id">
        {{ client.clientId }}
      </dd>
    </dl>
    <div
      v-if="client.redirectUri !== null"
      class="gmail__redirect"
      data-part="redirect"
    >
      <h3>{{ t('installation.gmail.form.redirect') }}</h3>
      <InstallationCopyField
        :label="t('installation.gmail.form.redirect')"
        :value="client.redirectUri"
      />
    </div>
    <h3>{{ t('installation.gmail.stepsTitle') }}</h3>
    <ol
      class="gmail__steps"
      data-part="gmail-steps"
    >
      <li
        v-for="step in steps"
        :key="step"
      >
        {{ t(`installation.gmail.steps.${step}`) }}
      </li>
    </ol>
    <form
      v-if="client.editable"
      class="gmail__form"
      novalidate
      @submit.prevent="submit"
    >
      <h3>{{ t('installation.gmail.form.title') }}</h3>
      <UiInput
        v-model="clientId"
        data-part="client-id"
        :label="t('installation.gmail.form.clientId')"
        autocomplete="off"
        :maxlength="255"
        required
      />
      <UiInput
        v-model="clientSecret"
        data-part="client-secret"
        type="password"
        :label="t('installation.gmail.form.clientSecret')"
        :hint="t('installation.gmail.form.secretHint')"
        autocomplete="new-password"
        :maxlength="1024"
        required
      />
      <div>
        <UiButton
          type="submit"
          data-part="save-client"
          :busy="busy"
        >
          {{ t('installation.gmail.form.save') }}
        </UiButton>
      </div>
    </form>
    <p class="gmail__warning">
      {{ t('installation.gmail.reconnect') }}
    </p>
    <UiDialog
      :open="confirming"
      :title="t('installation.gmail.confirm.title')"
      @close="cancel"
    >
      <p>{{ t('installation.gmail.confirm.text', { count: client.connectedMailboxes }) }}</p>
      <template #footer>
        <UiButton
          variant="secondary"
          @click="cancel"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          data-part="confirm-client"
          @click="confirm"
        >
          {{ t('installation.gmail.confirm.submit') }}
        </UiButton>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.gmail {
  display: grid;
  gap: var(--space-3);
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.gmail h2 {
  font-size: var(--text-lg);
}

.gmail h3 {
  font-size: var(--text-md);
}

.gmail__facts {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: var(--space-1) var(--space-3);
  margin: 0;
}

.gmail__facts dt {
  font-weight: 600;
}

.gmail__facts dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.gmail__redirect,
.gmail__form {
  display: grid;
  gap: var(--space-2);
}

.gmail__steps {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding-inline-start: var(--space-4);
}

.gmail__warning {
  padding: var(--space-2) var(--space-3);
  background: var(--blocked-bg) var(--hatch);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-sm);
}
</style>
