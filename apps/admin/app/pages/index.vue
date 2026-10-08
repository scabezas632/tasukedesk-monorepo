<script setup lang="ts">
const { t } = useI18n();
const api = useApi();
const { fetch: refreshSession } = useUserSession();
const { data: me, error } = await useFetch('/api/me', { key: 'me', $fetch: api }); // a 401 (the session ended) sends the user to /login: `api` carries the handler
const logoutFailed = ref(false);

async function logout() {
  logoutFailed.value = false;
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } catch {
    logoutFailed.value = true; // a 401 already sent the user to /login; anything else leaves them here, told
    return;
  }
  await refreshSession(); // the server cleared the cookie; this drops the copy the client keeps
  await navigateTo('/login');
}
</script>

<template>
  <main>
    <h1>{{ t('home.title') }}</h1>
    <p
      v-if="me && me.kind === 'AGENT'"
      data-testid="agent-name"
    >
      {{ t('home.welcome', { name: me.displayName }) }}
    </p>
    <p
      v-else-if="error"
      role="alert"
    >
      {{ t('errors.UNKNOWN') }}
    </p>
    <p
      v-if="logoutFailed"
      role="alert"
      data-testid="logout-error"
    >
      {{ t('errors.UNKNOWN') }}
    </p>
    <button
      type="button"
      @click="logout"
    >
      {{ t('auth.logout.action') }}
    </button>
  </main>
</template>
