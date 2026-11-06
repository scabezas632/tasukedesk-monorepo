<script setup lang="ts">
import { computed, ref } from 'vue';
import AuthFrame from '../components/auth/AuthFrame.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiInput from '../components/ui/UiInput.vue';
import UiNotice from '../components/ui/UiNotice.vue';
import type { TasuPose } from '../components/ui/UiTasu.vue';

/**
 * «Configurar Tasuke» (ADR-0052 §4): the first administrator of a self-hosted installation types the setup code of the API log and signs in with a provider of the code flow.
 * The BFF starts that sign-in with the code and answers where to send the browser; the return is the usual callback, which lands in the panel as the administrator.
 */
definePageMeta({ layout: false });

const { t, te } = useI18n();
const api = useApi();
const { data: setup, status } = await useFetch('/api/setup', { key: 'installation-setup', $fetch: api });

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

/** Tasu is at work on the installation's missing step, and fixes when something failed: a refused code or an API it cannot reach. */
const pose = computed<TasuPose>(() => (message.value !== undefined || status.value === 'error' ? 'fixing' : 'at-work'));
</script>

<template>
  <AuthFrame
    :title="t('auth.setup.title')"
    :pose="pose"
  >
    <template v-if="status === 'success' && setup?.status === 'CLAIMED'">
      <p data-testid="setup-claimed">{{ t('auth.setup.claimed') }}</p>
      <NuxtLink
        class="setup__link"
        to="/login"
      >{{ t('auth.setup.toLogin') }}</NuxtLink>
    </template>
    <form
      v-else-if="status === 'success' && setup"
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
        <span data-testid="setup-error">{{ message }}{{ failure?.retry === undefined ? '' : ` ${t('errors.retryAfter', { seconds: failure.retry })}` }}</span>
      </UiNotice>
      <p v-if="setup.providers.length === 0">{{ t('auth.setup.noProviders') }}</p>
      <ul
        v-else
        class="setup__providers"
      >
        <li
          v-for="provider in setup.providers"
          :key="provider.name"
        >
          <!-- The weight rule of the providers (DESIGN.md, Buttons): one is the action fill, two or more are all secondary. -->
          <UiButton
            :variant="setup.providers.length === 1 ? 'action' : 'secondary'"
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
    <p
      v-else-if="status === 'error'"
      role="alert"
    >
      {{ t('errors.API_UNREACHABLE') }}
    </p>
  </AuthFrame>
</template>

<style scoped>
.setup__form {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.setup__link {
  justify-self: start;
  font-weight: 700;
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
