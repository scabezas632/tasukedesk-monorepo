<script setup lang="ts">
import UiButton from '../components/ui/UiButton.vue';
import UiInput from '../components/ui/UiInput.vue';
import UiTasu from '../components/ui/UiTasu.vue';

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
</script>

<template>
  <main class="setup canvas">
    <div class="setup__card">
      <img
        class="setup__lockup"
        src="/brand/logo-lockup.webp"
        width="960"
        height="187"
        alt="Tasuke Desk"
      >
      <div class="setup__body">
        <div class="setup__text">
          <h1>{{ t('auth.setup.title') }}</h1>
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
            <p
              v-if="message"
              class="setup__error"
              role="alert"
              data-testid="setup-error"
            >
              {{ message }}
              <template v-if="failure?.retry !== undefined"> {{ t('errors.retryAfter', { seconds: failure.retry }) }}</template>
            </p>
            <p v-if="setup.providers.length === 0">{{ t('auth.setup.noProviders') }}</p>
            <ul
              v-else
              class="setup__providers"
            >
              <li
                v-for="provider in setup.providers"
                :key="provider.name"
              >
                <UiButton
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
        </div>
        <UiTasu
          pose="hello"
          :alt="t('auth.login.hello')"
          height="9rem"
        />
      </div>
    </div>
  </main>
</template>

<style scoped>
.setup {
  display: grid;
  place-items: center;
  min-height: 100vh;
  padding: var(--space-4);
}

.setup__card {
  display: grid;
  gap: var(--space-2);
  width: min(100%, 40rem);
  padding: var(--space-5);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-pop);
}

.setup__lockup {
  width: min(100%, 18rem);
  height: auto;
}

.setup__body {
  display: flex;
  flex-wrap: wrap-reverse;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  margin-top: var(--space-3);
}

.setup__text,
.setup__form {
  display: grid;
  flex: 1 1 18rem;
  gap: var(--space-3);
  min-width: 0;
}

.setup__where {
  color: var(--color-ink-muted);
}

.setup__error {
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  background: var(--blocked-bg) var(--hatch);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-sm);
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
