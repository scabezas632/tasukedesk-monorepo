<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ConnectZendeskRequest, ZendeskConnection } from '@tasuke/sdk';
import { formatDateTime } from '../../utils/format';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiInput from '../ui/UiInput.vue';

/**
 * ADR-0079 §2, «Conectar» (presentational): the Zendesk account of the organization, or the form that connects it. The token goes in a password field, is emitted once and
 * forgotten at once, whatever the answer; the connection shown afterwards never carries it (the API never answers it). The parent sends the calls and reads the connection again.
 */
const props = withDefaults(defineProps<{ connection: ZendeskConnection | null; busy?: boolean; finished?: boolean }>(), { busy: false, finished: false });
const emit = defineEmits<{ connect: [value: ConnectZendeskRequest]; test: []; disconnect: [] }>();
const { t, locale } = useI18n();

const MIN_RPM = 1;
const MAX_RPM = 2500;
const editing = ref(false);
const subdomain = ref('');
const email = ref('');
const apiToken = ref('');
const rpm = ref('');
const rpmError = ref<string | undefined>();
/** A send was tried: from then on each empty required field says it is needed. */
const tried = ref(false);
const requiredError = (value: string): string | undefined => (tried.value && value.trim() === '' ? t('zendeskImport.connect.form.required') : undefined);
const subdomainError = computed(() => requiredError(subdomain.value));
const emailError = computed(() => requiredError(email.value));
const tokenError = computed(() => requiredError(apiToken.value));
const confirming = ref(false);
const showForm = computed(() => props.connection === null || editing.value);

function openForm(): void {
  subdomain.value = props.connection?.subdomain ?? '';
  email.value = props.connection?.email ?? '';
  rpm.value = props.connection === null ? '' : String(props.connection.requestsPerMinute);
  apiToken.value = '';
  tried.value = false;
  editing.value = true;
}
function closeForm(): void {
  editing.value = false;
  apiToken.value = '';
  rpmError.value = undefined;
  tried.value = false;
}

/** The request budget, when given: a whole number within the API's range. `null` is a value the form refuses; `undefined` leaves the API's default. */
function requestsPerMinute(): number | null | undefined {
  const text = rpm.value.trim();
  if (text === '') return undefined;
  const value = Number(text);
  return /^\d+$/.test(text) && value >= MIN_RPM && value <= MAX_RPM ? value : null;
}

function submit(): void {
  const budget = requestsPerMinute();
  rpmError.value = budget === null ? t('zendeskImport.connect.form.requestsPerMinuteInvalid') : undefined;
  tried.value = true;
  if (budget === null || subdomain.value.trim() === '' || email.value.trim() === '' || apiToken.value === '') return;
  tried.value = false;
  const value: ConnectZendeskRequest = { subdomain: subdomain.value.trim(), email: email.value.trim(), apiToken: apiToken.value, ...(budget === undefined ? {} : { requestsPerMinute: budget }) };
  apiToken.value = ''; // never kept in the form once sent: a failed connection is typed again
  editing.value = false;
  emit('connect', value);
}

function confirmDisconnect(): void {
  confirming.value = false;
  emit('disconnect');
}
const lastTest = computed(() => {
  const test = props.connection?.lastTest ?? null;
  return test === null ? t('zendeskImport.connect.neverTested') : t('zendeskImport.connect.lastTest', { outcome: t(`zendeskImport.connect.outcome.${test.outcome}`), date: formatDateTime(test.at, locale.value) });
});
</script>

<template>
  <ConfigCard
    :title="t('zendeskImport.connect.title')"
    :purpose="t('zendeskImport.connect.purpose')"
    :state="connection === null ? 'off' : 'configured'"
    data-part="zendesk-connect"
  >
    <p
      v-if="finished && connection === null"
      class="zd-connect__note"
    >
      {{ t('zendeskImport.connect.afterFinish') }}
    </p>
    <template v-if="connection !== null && !editing">
      <dl class="zd-connect__facts">
        <dt>{{ t('zendeskImport.connect.facts.subdomain') }}</dt>
        <dd data-part="zendesk-subdomain-value">
          {{ connection.subdomain }}
        </dd>
        <dt>{{ t('zendeskImport.connect.facts.email') }}</dt>
        <dd>{{ connection.email }}</dd>
        <dt>{{ t('zendeskImport.connect.facts.requestsPerMinute') }}</dt>
        <dd>{{ connection.requestsPerMinute }}</dd>
        <dt>{{ t('zendeskImport.connect.facts.connectedAt') }}</dt>
        <dd>{{ formatDateTime(connection.connectedAt, locale) }}</dd>
        <dt>{{ t('zendeskImport.connect.facts.lastTest') }}</dt>
        <dd data-part="zendesk-last-test">
          {{ lastTest }}
        </dd>
      </dl>
      <div class="cfg-card__foot zd-connect__actions">
        <UiButton
          variant="secondary"
          data-part="zendesk-test"
          :busy="busy"
          @click="emit('test')"
        >
          {{ t('zendeskImport.connect.test') }}
        </UiButton>
        <UiButton
          variant="quiet"
          data-part="zendesk-replace"
          :disabled="busy"
          @click="openForm"
        >
          {{ t('zendeskImport.connect.replace') }}
        </UiButton>
        <UiButton
          variant="quiet"
          data-part="zendesk-disconnect"
          :disabled="busy"
          @click="confirming = true"
        >
          {{ t('zendeskImport.connect.disconnect') }}
        </UiButton>
      </div>
    </template>
    <form
      v-if="showForm"
      class="zd-connect__form"
      novalidate
      @submit.prevent="submit"
    >
      <h3>{{ t('zendeskImport.connect.form.title') }}</h3>
      <UiInput
        v-model="subdomain"
        data-part="zendesk-subdomain"
        :label="t('zendeskImport.connect.form.subdomain')"
        :hint="t('zendeskImport.connect.form.subdomainHint')"
        :error="subdomainError"
        autocomplete="off"
        :maxlength="63"
        required
      />
      <UiInput
        v-model="email"
        data-part="zendesk-email"
        type="email"
        :label="t('zendeskImport.connect.form.email')"
        :error="emailError"
        autocomplete="off"
        :maxlength="254"
        required
      />
      <UiInput
        v-model="apiToken"
        data-part="zendesk-token"
        type="password"
        :label="t('zendeskImport.connect.form.token')"
        :hint="t('zendeskImport.connect.form.tokenHint')"
        :error="tokenError"
        autocomplete="new-password"
        :maxlength="512"
        required
      />
      <details
        class="zd-connect__advanced"
        :open="rpmError !== undefined || undefined"
      >
        <summary>{{ t('zendeskImport.connect.form.advanced') }}</summary>
        <UiInput
          v-model="rpm"
          data-part="zendesk-rpm"
          type="text"
          :label="t('zendeskImport.connect.form.requestsPerMinute')"
          :hint="t('zendeskImport.connect.form.requestsPerMinuteHint')"
          :error="rpmError"
          :maxlength="4"
        />
      </details>
      <div class="zd-connect__actions">
        <UiButton
          type="submit"
          data-part="zendesk-connect-submit"
          :busy="busy"
        >
          {{ t('zendeskImport.connect.form.submit') }}
        </UiButton>
        <UiButton
          v-if="editing"
          variant="quiet"
          @click="closeForm"
        >
          {{ t('common.cancel') }}
        </UiButton>
      </div>
    </form>
    <UiDialog
      :open="confirming"
      :title="t('zendeskImport.connect.confirm.title')"
      @close="confirming = false"
    >
      <p>{{ t('zendeskImport.connect.confirm.text') }}</p>
      <template #footer>
        <UiButton
          variant="secondary"
          @click="confirming = false"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          data-part="zendesk-confirm-disconnect"
          @click="confirmDisconnect"
        >
          {{ t('zendeskImport.connect.confirm.submit') }}
        </UiButton>
      </template>
    </UiDialog>
  </ConfigCard>
</template>

<style scoped>
.zd-connect__facts {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: var(--space-1) var(--space-3);
  margin: 0;
}

.zd-connect__facts dt {
  font-weight: 600;
}

.zd-connect__facts dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.zd-connect__form {
  display: grid;
  gap: var(--space-3);
}

.zd-connect__form h3 {
  font-size: var(--text-md);
}

.zd-connect__advanced summary {
  cursor: pointer;
  min-height: var(--tap);
  display: flex;
  align-items: center;
  font-weight: 600;
}

.zd-connect__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.zd-connect__note {
  padding: var(--space-2) var(--space-3);
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-sm);
}
</style>
