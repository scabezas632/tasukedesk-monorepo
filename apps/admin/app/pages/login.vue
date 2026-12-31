<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import AuthFrame from '../components/auth/AuthFrame.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiNotice from '../components/ui/UiNotice.vue';
import { usePanelTasu } from '../composables/usePanelTasu';
import type { TasuPose } from '../utils/tasu';
import { tasuGreetingKey, tasuLineKey } from '../utils/tasu-words';
import { PROVIDER_SLUG } from '../../shared/utils/agent-invitation-bounds';
import { LOGIN_ERROR_CODES, SESSION_ENDED } from '../../shared/utils/login-error-codes';
import { ACCOUNT_CHOOSER, displayedLoginReference, loginReferenceOf, offersAccountChooser } from '../../shared/utils/login-reference';
import { greetingKey } from '../utils/greeting';
import { providerLoginHref } from '../utils/login-destination';
import { providerWeight } from '../utils/provider-weight';
import { withRetryAfter } from '../utils/retry-sentence';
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
/** With «Probar con otra cuenta» on offer, that is the view's main move and the providers step back; otherwise the weight rule. */
const providerVariant = computed(() => (otherAccount.value === undefined ? providerWeight(providers.value?.length) : 'secondary'));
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
  if (code === undefined || code === SESSION_ENDED) return undefined; // an ended session has its own notice (below)
  const key = LOGIN_ERROR_CODES.includes(code) && te(`errors.${code}`) ? code : 'UNKNOWN'; // not any key of the catalog: `?error=retryAfter` is not a reason
  const retry = typeof route.query.retry === 'string' ? Number(route.query.retry) : undefined;
  return { key, retry: Number.isInteger(retry) ? retry : undefined };
});
/**
 * T4, proposal 3 option A: a refused sign-in is one code and one text whatever the case behind it (the page never says whether the account exists, is deactivated, is not an
 * agent or is of another organization). It adds whom to ask and «Probar con otra cuenta», both decided by the code alone.
 */
const refused = computed(() => failure.value !== undefined && offersAccountChooser(failure.value.key));
/**
 * The opaque reference the BFF logged. The BFF decides which failure gets one (`referenceFor`), so the page shows it with any failure, not by the code; only a value of exactly the
 * reference's shape, and never without a failure notice to belong to.
 */
const reference = computed(() => {
  const value = failure.value === undefined ? undefined : loginReferenceOf(route.query.reference);
  return value === undefined ? undefined : displayedLoginReference(value);
});
/**
 * «Probar con otra cuenta»: the BFF names the code-flow provider a refused sign-in failed with (a bridge has no account chooser and is never named). The page offers it only for a
 * provider it lists, through the BFF's own start with the one fixed value that asks for the chooser; the BFF, not this link, decides what reaches the provider.
 */
const otherAccount = computed(() => {
  const named = route.query.provider;
  if (!refused.value || typeof named !== 'string' || !PROVIDER_SLUG.test(named)) return undefined;
  return providers.value?.some((provider) => provider.name === named) === true ? named : undefined;
});
/** Only lets the URL parser read the panel's own start address; the link keeps its path and query. */
const PANEL_BASE = 'http://panel.invalid';
const otherAccountHref = computed(() => {
  if (otherAccount.value === undefined) return undefined;
  const start = new URL(providerLoginHref(otherAccount.value, route.query.returnTo, route.hash), PANEL_BASE);
  start.searchParams.set(ACCOUNT_CHOOSER.param, ACCOUNT_CHOOSER.value);
  return `${start.pathname}${start.search}`;
});
/** F85: a reason in the query wins over the plain «session ended»: a navigation for a plain 401 may land first and be replaced by one that says why (a suspension). A redirect of the BFF that names `SESSION_ENDED` (the return of a link) is that plain end. */
const ended = computed(() => (endedOnArrival || route.query.error === SESSION_ENDED) && failure.value === undefined);
/** «Cerraste sesión» gives way to both: a reason in the query and a session the API ended say more than the agent's own sign-out. */
const signedOut = computed(() => signedOutOnArrival && failure.value === undefined && !ended.value);
/** T18: the page a signed-out agent was going to (with the fragment the browser kept), handed to the BFF when a provider is chosen; the BFF checks it and seals it with the sign-in. */
const startHref = (provider: string): string => providerLoginHref(provider, route.query.returnTo, route.hash);

/**
 * Tasu waves on the plain sign-in, fixes when a sign-in or the list of providers failed, is at work when there is no provider yet (configuration that is missing), and rests when the session
 * ended or the agent signed out (DESIGN.md, Tasu moments). The frame gives it words when it waves; after a session ended it says so too, unless a bubble speaks for it, and after a sign-out the
 * notice says the moment.
 */
const pose = computed<TasuPose>(() => {
  if (failure.value !== undefined || providersFailed.value) return 'fixing';
  if (noProviders.value) return 'at-work';
  return ended.value || signedOut.value ? 'resting' : 'hello';
});
/**
 * The greeting of the hour, only on the plain sign-in, said by Tasu in a speech bubble on the cover. Drawn once when the page opens, on the client (the browser's clock and `Math.random`), and kept while it stays open: a re-render or
 * a change of theme does not draw again. Tasu greets in the words of the category this browser saw last, and says a line of it while it rests; General only greets (ADR-0190).
 */
const greeting = ref<string>();
onMounted(() => (greeting.value = greetingKey(new Date(), Math.random)));
const plain = computed(() => pose.value === 'hello'); // no failure, no missing provider, no session that ended, no sign-out
const { category } = usePanelTasu();
const openedOn = new Date();
const speechKey = computed(() => {
  if (plain.value) return greeting.value === undefined ? undefined : tasuGreetingKey(category.value, greeting.value);
  return pose.value === 'resting' ? tasuLineKey(category.value, 'resting', openedOn) : undefined;
});
const speech = computed(() => (speechKey.value === undefined ? undefined : t(speechKey.value)));
const tasuAlt = computed(() => (ended.value && pose.value === 'resting' && speech.value === undefined ? t('auth.login.endedTitle') : undefined));
</script>

<template>
  <AuthFrame
    :title="t('auth.login.title')"
    :pose="pose"
    :tasu-alt="tasuAlt"
    :speech="speech"
  >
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
        <span data-testid="login-error">{{ withRetryAfter(t(`errors.${failure.key}`), failure.retry, t) }}</span>
      </UiNotice>
    </template>
    <div
      v-if="refused || reference"
      class="login__refused"
      data-part="refused-help"
    >
      <UiButton
        v-if="otherAccountHref"
        :href="otherAccountHref"
        data-part="other-account"
      >
        {{ t('auth.login.otherAccount') }}
      </UiButton>
      <p
        v-if="refused"
        data-part="ask-admin"
      >
        {{ t('auth.login.askAdmin') }}
      </p>
      <p
        v-if="reference"
        class="login__reference"
        data-part="reference"
      >
        {{ t('auth.login.reference', { reference }) }}
      </p>
    </div>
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
.login__refused {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
}

.login__refused p {
  margin: 0;
}

.login__refused :deep(.btn) {
  width: 100%;
}

.login__reference {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
}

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
