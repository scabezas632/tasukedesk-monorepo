<script setup lang="ts">
definePageMeta({ layout: false });

const { t, te } = useI18n();
onMounted(clearTicketCache); // whoever signs in next must not find the tickets of the one before
const route = useRoute();
const { data: providers, status } = await useFetch('/api/auth/providers', { key: 'auth-providers', $fetch: useApi() });

/** The reason a login failed, as a code the BFF put in the query; only codes with copy are shown, anything else reads as unknown. */
const failure = computed(() => {
  const code = typeof route.query.error === 'string' ? route.query.error : undefined;
  if (code === undefined) return undefined;
  const key = LOGIN_ERROR_CODES.includes(code) && te(`errors.${code}`) ? code : 'UNKNOWN'; // not any key of the catalog: `?error=retryAfter` is not a reason
  const retry = typeof route.query.retry === 'string' ? Number(route.query.retry) : undefined;
  return { key, retry: Number.isInteger(retry) ? retry : undefined };
});
</script>

<template>
  <main>
    <h1>{{ t('auth.login.title') }}</h1>
    <p v-if="failure" role="alert" data-testid="login-error">
      {{ t(`errors.${failure.key}`) }}
      <template v-if="failure.retry !== undefined"> {{ t('errors.retryAfter', { seconds: failure.retry }) }}</template>
    </p>
    <p v-if="status === 'success' && providers?.length === 0">{{ t('auth.login.noProviders') }}</p>
    <ul v-else>
      <li v-for="provider in providers" :key="provider.name">
        <!-- A full navigation on purpose: the BFF answers with a redirect to the identity provider. -->
        <a :href="`/api/auth/login/${encodeURIComponent(provider.name)}`">{{ t('auth.login.continueWith', { provider: provider.label }) }}</a>
      </li>
    </ul>
  </main>
</template>
