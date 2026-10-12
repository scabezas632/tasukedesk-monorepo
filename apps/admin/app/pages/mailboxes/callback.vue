<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { callbackAnswerOf, takeConnectReturnPath } from '../../utils/mailboxes';
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../../components/ui/UiButton.vue';
import UiState from '../../components/ui/UiState.vue';

/**
 * Where Google sends the browser back after the consent of a mailbox (ADR-0048 §2: the installation's `GMAIL_OAUTH_REDIRECT_URI`). The code and the state go to the API through the BFF,
 * once, and the address is cleaned at once so they stay in no history; then the agent is back on the screen that started it. A refusal is said in words, with the way back.
 */
const { t, te } = useI18n();
const route = useRoute();
const api = useApi();
useHead({ title: () => t('mailboxes.callback.title') });

const failure = ref<string>();
const back = ref('/platform/mailboxes');

onMounted(async () => {
  const answer = callbackAnswerOf(route.query);
  back.value = takeConnectReturnPath(window.sessionStorage);
  window.history.replaceState(window.history.state, '', route.path); // the code is single use; it still never stays in the address bar
  if (answer.kind === 'FAILED') {
    failure.value = answer.code;
    return;
  }
  try {
    await api('/api/mailbox-connections', { method: 'POST', body: { state: answer.state, code: answer.code } });
  } catch (error) {
    failure.value = problemCode(error);
    return;
  }
  pushToast({ kind: 'success', message: t('mailboxes.toast.connected') });
  await navigateTo(back.value, { replace: true });
});
</script>

<template>
  <main
    class="callback"
    data-part="mailbox-callback"
  >
    <UiState
      v-if="failure === undefined"
      kind="loading"
      :title="t('mailboxes.callback.working')"
    />
    <template v-else>
      <UiState
        kind="error"
        :title="t('mailboxes.callback.failed')"
        :description="t(problemMessageKey(failure, (key) => te(key)))"
        :code="failure"
      />
      <UiButton
        data-part="back"
        @click="navigateTo(back)"
      >
        {{ t('mailboxes.callback.back') }}
      </UiButton>
    </template>
  </main>
</template>

<style scoped>
.callback {
  display: grid;
  gap: var(--space-4);
  justify-items: center;
  padding: var(--space-6);
}
</style>
