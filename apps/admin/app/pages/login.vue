<script setup lang="ts">
import AuthFrame from '../components/auth/AuthFrame.vue';
import UiNotice from '../components/ui/UiNotice.vue';
import type { TasuPose } from '../components/ui/UiTasu.vue';
import { greetingKey } from '../utils/greeting';
import { providerLoginHref } from '../utils/login-destination';

definePageMeta({ layout: false });

const { t, te } = useI18n();
onMounted(forgetAgentData); // whoever signs in next must not find the tickets of the one before
const route = useRoute();
const { data: providers, status } = await useFetch('/api/auth/providers', { key: 'auth-providers', $fetch: useApi() });
/** ADR-0052: a self-hosted installation without an administrator offers «Configurar Tasuke». Not awaited: the login page never waits for it (a hosted panel answers 404). */
const { data: setup } = useFetch('/api/setup', { key: 'installation-setup', $fetch: useApi(), lazy: true });

/** Set by the handler of the API's answers when a session ended behind the panel (a 401): the page says so, and Tasu rests instead of waving. Read once: the next visit greets again. */
const endedState = useState('session-ended', () => false);
const endedOnArrival = endedState.value;
onMounted(() => (endedState.value = false));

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
/** T18: the page a signed-out agent was going to (with the fragment the browser kept), handed to the BFF when a provider is chosen; the BFF checks it and seals it with the sign-in. */
const startHref = (provider: string): string => providerLoginHref(provider, route.query.returnTo, route.hash);

/** Tasu waves on the plain sign-in, rests when the session ended and fixes when a sign-in failed (DESIGN.md, Tasu moments). */
const pose = computed<TasuPose>(() => (failure.value !== undefined ? 'fixing' : ended.value ? 'resting' : 'hello'));
const tasuAlt = computed(() => (pose.value === 'hello' ? t('auth.login.hello') : pose.value === 'resting' ? t('auth.login.endedTitle') : ''));
/**
 * The greeting of the hour, only on the plain sign-in. Drawn once when the page opens, on the client (the browser's clock and `Math.random`), and kept while it stays open: a re-render or
 * a change of theme does not draw again.
 */
const greeting = ref<string>();
onMounted(() => (greeting.value = greetingKey(new Date(), Math.random)));
const greetingText = computed(() => (greeting.value === undefined || failure.value !== undefined || ended.value ? undefined : t(greeting.value)));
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
        v-if="failure"
        tone="error"
        data-testid="login-error"
      >
        {{ t(`errors.${failure.key}`) }}
        <template v-if="failure.retry !== undefined"> {{ t('errors.retryAfter', { seconds: failure.retry }) }}</template>
      </UiNotice>
    </template>
    <p v-if="status === 'success' && providers?.length === 0">{{ t('auth.login.noProviders') }}</p>
    <ul
      v-else
      class="login__providers"
    >
      <li
        v-for="provider in providers"
        :key="provider.name"
      >
        <!-- A full navigation on purpose: the BFF answers with a redirect to the identity provider. -->
        <a
          class="login__provider"
          :href="startHref(provider.name)"
        >{{ t('auth.login.continueWith', { provider: provider.label }) }}</a>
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

.login__provider {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: var(--tap);
  padding: var(--space-2) var(--space-4);
  font-weight: 700;
  color: var(--color-action-ink);
  text-decoration: none;
  background: var(--color-action);
  border-radius: var(--radius-md);
}

.login__setup {
  justify-self: start;
  font-weight: 700;
  color: var(--color-action-text);
}

.login__provider:hover {
  background: var(--color-action-hover);
}
</style>
