<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import AuthFrame from '../components/auth/AuthFrame.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiNotice from '../components/ui/UiNotice.vue';
import type { TasuPose } from '../components/ui/UiTasu.vue';
import { LOGIN_ERROR_CODES } from '../../shared/utils/login-error-codes';
import { greetingKey } from '../utils/greeting';
import { providerLoginHref } from '../utils/login-destination';
import { SIGNED_OUT_STATE } from '../utils/logout';

definePageMeta({ layout: false });

const { t, te } = useI18n();
onMounted(forgetAgentData); // whoever signs in next must not find the tickets of the one before
const route = useRoute();
/**
 * Proposal 2: not awaited, so the page shows while the list loads (a quiet line) and when it fails (a titled error with «Reintentar», which asks again without reloading the page).
 * The failure stays on view while a retry is pending, so the page does not flash back to the loading line, and goes once the list answers.
 */
const { data: providers, status, refresh } = useFetch('/api/auth/providers', { key: 'auth-providers', $fetch: useApi(), lazy: true });
const providersFailed = ref(false);
watch(
  status,
  (now) => {
    if (now === 'error') providersFailed.value = true;
    else if (now === 'success') providersFailed.value = false;
  },
  { immediate: true },
);
const loadingProviders = computed(() => !providersFailed.value && status.value !== 'success' && status.value !== 'error');
const noProviders = computed(() => status.value === 'success' && providers.value?.length === 0);
/** The weight rule (DESIGN.md, Buttons): one provider is the view's main move, the action fill; two or more are parallel moves, all secondary. */
const providerVariant = computed(() => (providers.value?.length === 1 ? 'action' : 'secondary'));
function retryProviders(): void {
  void refresh();
}
/** ADR-0052: a self-hosted installation without an administrator offers «Configurar Tasuke». Not awaited: the login page never waits for it (a hosted panel answers 404). */
const { data: setup } = useFetch('/api/setup', { key: 'installation-setup', $fetch: useApi(), lazy: true });

/** Set by the handler of the API's answers when a session ended behind the panel (a 401): the page says so, and Tasu rests instead of waving. Read once: the next visit greets again. */
const endedState = useState('session-ended', () => false);
const endedOnArrival = endedState.value;
/** Proposal 6: set by `leavePanel` when the agent signed out from the panel; in memory only, so a link cannot fake it and a reload drops it. Read once, like the one above. */
const signedOutState = useState(SIGNED_OUT_STATE, () => false);
const signedOutOnArrival = signedOutState.value;
onMounted(() => {
  endedState.value = false;
  signedOutState.value = false;
});

/** The reason a login failed, as a code the BFF put in the query; only codes with copy are shown, anything else reads as unknown. */
const failure = computed(() => {
  const code = typeof route.query.error === 'string' ? route.query.error : undefined;
  if (code === undefined) return undefined;
  const key = LOGIN_ERROR_CODES.includes(code) && te(`errors.${code}`) ? code : 'UNKNOWN'; // not any key of the catalog: `?error=retryAfter` is not a reason
  const retry = typeof route.query.retry === 'string' ? Number(route.query.retry) : undefined;
  return { key, retry: Number.isInteger(retry) ? retry : undefined };
});
/** F85: a reason in the query wins over the plain «session ended»: a navigation for a plain 401 may land first and be replaced by one that says why (a suspension). */
const ended = computed(() => endedOnArrival && failure.value === undefined);
/** «Cerraste sesión» gives way to both: a reason in the query and a session the API ended say more than the agent's own sign-out. */
const signedOut = computed(() => signedOutOnArrival && failure.value === undefined && !ended.value);
/** T18: the page a signed-out agent was going to (with the fragment the browser kept), handed to the BFF when a provider is chosen; the BFF checks it and seals it with the sign-in. */
const startHref = (provider: string): string => providerLoginHref(provider, route.query.returnTo, route.hash);

/**
 * Tasu waves on the plain sign-in, fixes when a sign-in or the list of providers failed, is at work when there is no provider yet (configuration that is missing), and rests when the session
 * ended or the agent signed out (DESIGN.md, Tasu moments). The frame gives it words when it waves; after a session ended it says so too, and after a sign-out the notice says the moment.
 */
const pose = computed<TasuPose>(() => {
  if (failure.value !== undefined || providersFailed.value) return 'fixing';
  if (noProviders.value) return 'at-work';
  return ended.value || signedOut.value ? 'resting' : 'hello';
});
const tasuAlt = computed(() => (pose.value === 'resting' && ended.value ? t('auth.login.endedTitle') : undefined));
/**
 * The greeting of the hour, only on the plain sign-in. Drawn once when the page opens, on the client (the browser's clock and `Math.random`), and kept while it stays open: a re-render or
 * a change of theme does not draw again.
 */
const greeting = ref<string>();
onMounted(() => (greeting.value = greetingKey(new Date(), Math.random)));
const plain = computed(() => pose.value === 'hello'); // no failure, no missing provider, no session that ended, no sign-out
const greetingText = computed(() => (greeting.value === undefined || !plain.value ? undefined : t(greeting.value)));
</script>

<template>
  <AuthFrame
    :title="t('auth.login.title')"
    :pose="pose"
    :tasu-alt="tasuAlt"
  >
    <template
      v-if="greetingText"
      #kicker
    >
      <span data-part="greeting">{{ greetingText }}</span>
    </template>
    <template #notice>
      <UiNotice
        v-if="ended"
        tone="warning"
        :title="t('auth.login.endedTitle')"
        silent
        data-part="ended"
      >
        {{ t('auth.login.endedText') }}
      </UiNotice>
      <UiNotice
        v-if="signedOut"
        tone="success"
        :title="t('auth.logout.doneTitle')"
        silent
        data-part="signed-out"
      >
        {{ t('auth.logout.doneText') }}
      </UiNotice>
      <UiNotice
        v-if="failure"
        tone="error"
        :title="t('auth.login.failedTitle')"
        data-part="login-failed"
      >
        <!-- The wait is its own sentence after the reason, so the space between them is written, not left to whitespace that Vue condenses. -->
        <span data-testid="login-error">{{ t(`errors.${failure.key}`) }}{{ failure.retry === undefined ? '' : ` ${t('errors.retryAfter', { seconds: failure.retry })}` }}</span>
      </UiNotice>
    </template>
    <template v-if="providersFailed">
      <UiNotice
        tone="error"
        :title="t('auth.login.providersFailedTitle')"
        data-part="providers-failed"
      >
        {{ t('auth.login.providersFailed') }}
      </UiNotice>
      <UiButton
        class="login__retry"
        data-part="providers-retry"
        :busy="status === 'pending'"
        @click="retryProviders"
      >
        {{ t('common.retry') }}
      </UiButton>
    </template>
    <p
      v-else-if="loadingProviders"
      class="login__loading"
      role="status"
      data-part="providers-loading"
    >
      {{ t('auth.login.loadingProviders') }}
    </p>
    <UiNotice
      v-else-if="noProviders"
      tone="warning"
      :title="t('auth.login.noProvidersTitle')"
      data-part="no-providers"
    >
      {{ t('auth.login.noProviders') }}
    </UiNotice>
    <ul
      v-else
      class="login__providers"
      data-part="providers"
    >
      <li
        v-for="provider in providers"
        :key="provider.name"
      >
        <!-- A full navigation on purpose: the BFF answers with a redirect to the identity provider. -->
        <UiButton
          :href="startHref(provider.name)"
          :variant="providerVariant"
        >
          {{ t('auth.login.continueWith', { provider: provider.label }) }}
        </UiButton>
      </li>
    </ul>
    <NuxtLink
      v-if="setup?.status === 'UNCLAIMED'"
      class="login__setup"
      to="/setup"
      data-testid="login-setup"
    >{{ t('auth.setup.offer') }}</NuxtLink>
  </AuthFrame>
</template>

<style scoped>
.login__providers {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.login__providers :deep(.btn) {
  width: 100%;
}

.login__retry {
  justify-self: start;
}

.login__loading {
  margin: 0;
  color: var(--color-ink-muted);
}

.login__setup {
  justify-self: start;
  font-weight: 700;
  color: var(--color-action-text);
}
</style>
