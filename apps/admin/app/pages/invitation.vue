<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import AuthFrame from '../components/auth/AuthFrame.vue';
import UiButton from '../components/ui/UiButton.vue';
import { INVITATION_VALUE, PROVIDER_SLUG } from '../../shared/utils/agent-invitation-bounds';
import UiNotice from '../components/ui/UiNotice.vue';
import { REDIRECT_DELAY_MS } from '../utils/invitation-redirect';
import { problemCode } from '../utils/problem';
import { withRetryAfter } from '../utils/retry-sentence';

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
/**
 * T4, proposal 5: the BFF sends an invitation whose account is already another agent's back here (`?error=IDENTITY_LINKED_TO_ANOTHER_AGENT`, that code exactly). The value is
 * not kept anywhere (ADR-0069 §6), so the page cannot try again by itself: it says what to do, and never names or describes the other agent.
 */
const LINKED = 'IDENTITY_LINKED_TO_ANOTHER_AGENT';
const linked = ref(false);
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
  if (new URLSearchParams(window.location.search).get('error') === LINKED) {
    linked.value = true; // whatever the fragment held, nothing starts from here
    return;
  }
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
  <AuthFrame
    :title="t('auth.invitation.title')"
    :pose="failure || linked ? 'fixing' : 'hello'"
  >
    <template #notice>
      <UiNotice
        v-if="linked"
        tone="error"
        :title="t('auth.invitation.linkedTitle')"
        data-part="invitation-linked"
      >
        <p class="invitation__intro">{{ t('auth.invitation.linkedIntro') }}</p>
        <ol
          class="invitation__linked-steps"
          data-part="linked-steps"
        >
          <li>{{ t('auth.invitation.linkedStep1') }}</li>
          <li>{{ t('auth.invitation.linkedStep2') }}</li>
          <li>{{ t('auth.invitation.linkedStep3') }}</li>
        </ol>
      </UiNotice>
      <UiNotice
        v-if="failure"
        tone="error"
        :title="t('auth.invitation.failedTitle')"
        data-part="invitation-failed"
      >
        <span data-testid="invitation-error">{{ withRetryAfter(t(`errors.${failure.key}`), failure.retry, t) }}</span>
      </UiNotice>
    </template>
    <div class="invitation__steps">
      <NuxtLink
        v-if="linked"
        class="invitation__link"
        to="/login"
        data-part="to-login"
      >
        {{ t('auth.invitation.toLogin') }}
      </NuxtLink>
      <template v-else-if="failure">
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
  </AuthFrame>
</template>

<style scoped>
.invitation__steps {
  display: grid;
  justify-items: start;
  gap: var(--space-3);
  min-width: 0;
}

.invitation__intro {
  margin: 0;
}

.invitation__linked-steps {
  display: grid;
  gap: var(--space-1);
  margin: var(--space-2) 0 0;
  padding-inline-start: var(--space-5);
}

.invitation__link {
  font-weight: 700;
}
</style>
