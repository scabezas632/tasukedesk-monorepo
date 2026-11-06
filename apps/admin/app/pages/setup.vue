<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import AuthFrame from '../components/auth/AuthFrame.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiInput from '../components/ui/UiInput.vue';
import UiNotice from '../components/ui/UiNotice.vue';
import type { TasuPose } from '../components/ui/UiTasu.vue';
import { providerWeight } from '../utils/provider-weight';
import { withRetryAfter } from '../utils/retry-sentence';

/**
 * «Configurar Tasuke» (ADR-0052 §4): the first administrator of a self-hosted installation types the setup code of the API log and signs in with a provider of the code flow.
 * The BFF starts that sign-in with the code and answers where to send the browser; the return is the usual callback, which lands in the panel as the administrator.
 */
definePageMeta({ layout: false });

const { t, te } = useI18n();
const api = useApi();
const { data: setup, status, refresh } = await useFetch('/api/setup', { key: 'installation-setup', $fetch: api });
/**
 * Proposal 8: an installation the panel cannot read is a titled error with «Reintentar», which asks again without reloading the page. The notice stays while the retry is pending,
 * so the page does not go blank in between, and goes once the API answers.
 */
const unreachable = ref(status.value === 'error');
watch(status, (now) => {
  if (now === 'error') unreachable.value = true;
  else if (now === 'success') unreachable.value = false;
});
function retry(): void {
  void refresh();
}
const read = computed(() => !unreachable.value && status.value === 'success' && setup.value);
const claimed = computed(() => read.value && setup.value?.status === 'CLAIMED');
/** Without a provider of the code flow the setup cannot be finished: the warning says what to configure and the form offers no way on, so nothing looks finishable. */
const noProviders = computed(() => read.value && !claimed.value && setup.value?.providers.length === 0);

const code = ref('');
const pending = ref<string | undefined>(undefined);
const failure = ref<{ key: string; retry?: number } | undefined>(undefined);

/** The code a problem of the BFF carries (`data.code`), when it has copy; anything else reads as unknown. */
function failureOf(error: unknown): { key: string; retry?: number } {
  const response = (error as { response?: { headers?: Headers; _data?: { data?: { code?: unknown } } } }).response;
  const reported = response?._data?.data?.code;
  const key = typeof reported === 'string' && te(`errors.${reported}`) ? reported : 'UNKNOWN';
  const retry = Number(response?.headers?.get('retry-after') ?? Number.NaN);
  return Number.isInteger(retry) ? { key, retry } : { key };
}

async function claim(provider: string): Promise<void> {
  failure.value = undefined;
  if (code.value.trim() === '') {
    failure.value = { key: 'codeRequired' };
    return;
  }
  pending.value = provider;
  try {
    const { location } = await api<{ location: string }>('/api/setup', { method: 'POST', body: { code: code.value, provider } });
    window.location.assign(location); // a full navigation: the identity provider's page
  } catch (error) {
    failure.value = failureOf(error);
    pending.value = undefined;
  }
}

const message = computed(() => {
  const current = failure.value;
  if (current === undefined) return undefined;
  return current.key === 'codeRequired' ? t('auth.setup.codeRequired') : t(`errors.${current.key}`);
});

/** Tasu is at work on the installation's missing step, fixes when something failed (a refused code or an API it cannot reach) and rests once there is nothing left to set up. */
const pose = computed<TasuPose>(() => {
  if (message.value !== undefined || unreachable.value) return 'fixing';
  return claimed.value ? 'resting' : 'at-work';
});
</script>

<template>
  <AuthFrame
    :title="t('auth.setup.title')"
    :pose="pose"
  >
    <template v-if="unreachable">
      <UiNotice
        tone="error"
        :title="t('auth.setup.unreachableTitle')"
        data-part="setup-unreachable"
      >
        {{ t('errors.API_UNREACHABLE') }}
      </UiNotice>
      <UiButton
        class="setup__retry"
        data-part="setup-retry"
        :busy="status === 'pending'"
        @click="retry"
      >
        {{ t('common.retry') }}
      </UiButton>
    </template>
    <!-- A fact, not a notice: nothing is at risk, and the one move left is the main action. -->
    <template v-else-if="claimed">
      <UiNotice
        tone="fact"
        data-part="setup-claimed"
      >
        <span data-testid="setup-claimed">{{ t('auth.setup.claimed') }}</span>
      </UiNotice>
      <UiButton
        class="setup__to-login"
        href="/login"
        data-part="to-login"
      >
        {{ t('auth.setup.toLogin') }}
      </UiButton>
    </template>
    <form
      v-else-if="read && setup"
      class="setup__form"
      @submit.prevent="setup.providers[0] && claim(setup.providers[0].name)"
    >
      <p>{{ t('auth.setup.intro') }}</p>
      <p class="setup__where">{{ t('auth.setup.where') }}</p>
      <UiInput
        v-model="code"
        :label="t('auth.setup.code')"
        :hint="t('auth.setup.codeHint')"
        :maxlength="128"
        autocomplete="one-time-code"
        required
      />
      <UiNotice
        v-if="message"
        tone="error"
        :title="t('auth.setup.failedTitle')"
        data-part="setup-failed"
      >
        <span data-testid="setup-error">{{ withRetryAfter(message, failure?.retry, t) }}</span>
      </UiNotice>
      <UiNotice
        v-if="noProviders"
        tone="warning"
        :title="t('auth.setup.noProvidersTitle')"
        data-part="setup-no-providers"
      >
        {{ t('auth.setup.noProviders') }}
      </UiNotice>
      <ul
        v-else
        class="setup__providers"
      >
        <li
          v-for="provider in setup.providers"
          :key="provider.name"
        >
          <UiButton
            :variant="providerWeight(setup.providers.length)"
            :type="provider === setup.providers[0] ? 'submit' : 'button'"
            :busy="pending === provider.name"
            :disabled="pending !== undefined && pending !== provider.name"
            @click.prevent="claim(provider.name)"
          >
            {{ t('auth.setup.continueWith', { provider: provider.label }) }}
          </UiButton>
        </li>
      </ul>
    </form>
  </AuthFrame>
</template>

<style scoped>
.setup__form {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.setup__retry,
.setup__to-login {
  justify-self: start;
}

.setup__where {
  color: var(--color-ink-muted);
}

.setup__providers {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.setup__providers :deep(.btn) {
  width: 100%;
}
</style>
