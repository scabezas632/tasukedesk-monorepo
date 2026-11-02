<script setup lang="ts">
import BrandLockup from '../components/shell/BrandLockup.vue';
import ThemeSelect from '../components/shell/ThemeSelect.vue';
import UiTasu from '../components/ui/UiTasu.vue';
import { useThemePreference } from '../composables/useThemePreference';
import { providerLoginHref } from '../utils/login-destination';

definePageMeta({ layout: false });

const { t, te } = useI18n();
const { preference: themePreference, choose: chooseTheme } = useThemePreference();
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
</script>

<template>
  <main class="login canvas">
    <div class="login__card">
      <BrandLockup />
      <p class="login__tagline">
        {{ t('auth.login.tagline') }}
      </p>
      <div class="login__body">
        <div class="login__text">
          <h1>{{ t('auth.login.title') }}</h1>
          <p
            v-if="ended"
            class="login__ended"
            data-part="ended"
          >
            <strong>{{ t('auth.login.endedTitle') }}</strong>
            {{ t('auth.login.endedText') }}
          </p>
          <p
            v-if="failure"
            class="login__error"
            role="alert"
            data-testid="login-error"
          >
            {{ t(`errors.${failure.key}`) }}
            <template v-if="failure.retry !== undefined"> {{ t('errors.retryAfter', { seconds: failure.retry }) }}</template>
          </p>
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
        </div>
        <UiTasu
          :pose="ended ? 'resting' : 'hello'"
          :alt="ended ? t('auth.login.endedTitle') : t('auth.login.hello')"
          height="11rem"
        />
      </div>
      <ThemeSelect
        class="login__theme"
        :model-value="themePreference"
        @update:model-value="chooseTheme"
      />
    </div>
  </main>
</template>

<style scoped>
.login {
  display: grid;
  place-items: center;
  min-height: 100vh;
  padding: var(--space-4);
}

.login__card {
  display: grid;
  gap: var(--space-2);
  width: min(100%, 38rem);
  padding: var(--space-5);
  --color-surface: var(--color-surface-pop); /* what lies on this layer takes its surface too */
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-pop);
}

.login__theme {
  justify-content: flex-end;
  margin-top: var(--space-3);
}

.login__tagline {
  font-family: var(--font-planner);
  font-weight: 600;
  color: var(--color-ink-muted);
}

.login__body {
  display: flex;
  flex-wrap: wrap-reverse;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  margin-top: var(--space-4);
}

.login__text {
  display: grid;
  flex: 1 1 15rem;
  gap: var(--space-3);
  min-width: 0;
}

.login__ended,
.login__error {
  padding: var(--space-2) var(--space-3);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}

/* A session that ended is not a failure: a warning, yellow. */
.login__ended {
  background: var(--color-warning-bg);
  border-color: var(--color-warning-line);
}

.login__ended strong {
  display: block;
}

.login__error {
  font-weight: 600;
}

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
  font-weight: 700;
  color: var(--color-action);
}

.login__provider:hover {
  background: var(--color-action-hover);
}
</style>
