<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import UiButton from '../components/ui/UiButton.vue';
import UiTasu from '../components/ui/UiTasu.vue';
import { INVITATION_VALUE, PROVIDER_SLUG } from '../../shared/utils/agent-invitation-bounds';
import { REDIRECT_DELAY_MS } from '../utils/invitation-redirect';
import { problemCode } from '../utils/problem';

/**
 * The page an invitation link opens (ADR-0069 §6): `/invitation?provider=<slug>#<value>`. It reads the value from the fragment, takes it out of the address bar at once (no history
 * entry, bookmark or later screenshot keeps it), and asks the BFF to start the sign-in with it; the return is the usual callback, where the API links the account to the agent.
 * The value stays in this component only, for a retry after a passing failure; it is never stored or logged.
 */
definePageMeta({ layout: false });

const { t, te } = useI18n();
const api = useApi();

/** Refusals that mean the link itself is no good: unknown, expired, already used, of a provider the panel does not offer, or malformed. Asking again changes nothing. */
const INVALID = new Set(['INVITATION_INVALID', 'UNKNOWN_PROVIDER', 'VALIDATION_FAILED']);

type Failure = { readonly key: string; readonly retry?: number; readonly retryable: boolean };
const failure = ref<Failure>();
const pending = ref(false);
/** The provider's address once the BFF answered: the page says it is going there and offers a link, then goes after a pause the sentence can be read in. */
const redirect = ref<string>();
let redirectTimer: ReturnType<typeof setTimeout> | undefined;
let invitation: { readonly value: string; readonly provider: string } | undefined;

function failureOf(error: unknown): Failure {
  const code = problemCode(error);
  if (INVALID.has(code)) return { key: 'INVITATION_INVALID', retryable: false };
  const key = te(`errors.${code}`) ? code : 'UNKNOWN';
  const headers = (error as { response?: { headers?: Headers } }).response?.headers;
  const retry = Number(headers?.get('retry-after') ?? Number.NaN);
  return Number.isInteger(retry) ? { key, retry, retryable: true } : { key, retryable: true };
}

async function start(): Promise<void> {
  if (invitation === undefined || pending.value) return;
  pending.value = true;
  failure.value = undefined;
  try {
    const { location } = await api<{ location: string }>('/api/invitation', { method: 'POST', body: { invitation: invitation.value, provider: invitation.provider } });
    redirect.value = location;
    redirectTimer = setTimeout(() => window.location.assign(location), REDIRECT_DELAY_MS); // a full navigation: the identity provider's page
  } catch (error) {
    failure.value = failureOf(error);
    pending.value = false;
  }
}

onMounted(() => {
  const value = window.location.hash.slice(1);
  const provider = new URLSearchParams(window.location.search).get('provider') ?? '';
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`);
  if (!INVITATION_VALUE.test(value) || !PROVIDER_SLUG.test(provider)) {
    failure.value = { key: 'INVITATION_INVALID', retryable: false };
    return;
  }
  invitation = { value, provider };
  void start();
});

onBeforeUnmount(() => clearTimeout(redirectTimer));
</script>

<template>
  <main class="invitation canvas">
    <div class="invitation__card">
      <img
        class="invitation__lockup"
        src="/brand/logo-lockup.webp"
        width="960"
        height="187"
        alt="Tasuke Desk"
      >
      <div class="invitation__body">
        <div class="invitation__text">
          <h1>{{ t('auth.invitation.title') }}</h1>
          <template v-if="failure">
            <p
              class="invitation__error"
              role="alert"
              data-testid="invitation-error"
            >
              {{ t(`errors.${failure.key}`) }}<template v-if="failure.retry !== undefined"> {{ t('errors.retryAfter', { seconds: failure.retry }) }}</template>
            </p>
            <UiButton
              v-if="failure.retryable"
              data-part="retry"
              :busy="pending"
              @click="start"
            >
              {{ t('common.retry') }}
            </UiButton>
            <NuxtLink
              class="invitation__link"
              to="/login"
            >
              {{ t('auth.invitation.toLogin') }}
            </NuxtLink>
          </template>
          <template v-else-if="redirect">
            <p
              role="status"
              data-part="redirecting"
            >
              {{ t('auth.invitation.redirecting') }}
            </p>
            <a
              class="invitation__link"
              :href="redirect"
              data-part="continue"
            >{{ t('auth.invitation.continue') }}</a>
          </template>
          <p
            v-else
            role="status"
            data-part="starting"
          >
            {{ t('auth.invitation.starting') }}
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
.invitation {
  display: grid;
  place-items: center;
  min-height: 100vh;
  padding: var(--space-4);
}

.invitation__card {
  display: grid;
  gap: var(--space-2);
  width: min(100%, 40rem);
  padding: var(--space-5);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-pop);
}

.invitation__lockup {
  width: min(100%, 18rem);
  height: auto;
}

.invitation__body {
  display: flex;
  flex-wrap: wrap-reverse;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  margin-top: var(--space-3);
}

.invitation__text {
  display: grid;
  flex: 1 1 18rem;
  justify-items: start;
  gap: var(--space-3);
  min-width: 0;
}

.invitation__error {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  background: var(--blocked-bg) var(--hatch);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-sm);
}
</style>
