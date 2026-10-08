<script setup lang="ts">
const { t } = useI18n();
const api = useApi();
const { fetch: refreshSession } = useUserSession();
const { data: me, error } = await useFetch('/api/me', { key: 'me' });

async function logout() {
  await api('/api/auth/logout', { method: 'POST' });
  await refreshSession(); // the server cleared the cookie; this drops the copy the client keeps
  await navigateTo('/login');
}
</script>

<template>
  <main>
    <h1>{{ t('home.title') }}</h1>
    <p v-if="me && me.kind === 'AGENT'" data-testid="agent-name">{{ t('home.welcome', { name: me.displayName }) }}</p>
    <p v-else-if="error" role="alert">{{ t('errors.UNKNOWN') }}</p>
    <button type="button" @click="logout">{{ t('auth.logout.action') }}</button>
  </main>
</template>
