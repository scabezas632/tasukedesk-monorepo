<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { LINEAR_ORGANIZATION_PAGE, linearCallbackAnswerOf, takeLinearReturn } from '../../../utils/linear';
import { problemCode, problemMessageKey } from '../../../utils/problem';
import { pushToast } from '../../../utils/toasts';
import UiButton from '../../../components/ui/UiButton.vue';
import UiState from '../../../components/ui/UiState.vue';

/**
 * Where Linear sends the browser back after the consent (ADR-0124 §1: the redirect the API's Linear configuration names, `/integrations/linear/callback`). The code and the state go to the
 * API through the BFF, once, and the address is cleaned at once so they stay in no history; then the administrator is back on the screen that started it. A refusal (the consent denied, the
 * workspace connected to another organization) is said in words, with the way back.
 */
const { t, te } = useI18n();
const route = useRoute();
const api = useApi();
useHead({ title: () => t('linear.callback.title') });

const failure = ref<string>();
const back = ref(LINEAR_ORGANIZATION_PAGE);

const goBack = (): void => void navigateTo(back.value);

onMounted(async () => {
  const answer = linearCallbackAnswerOf(route.query);
  back.value = takeLinearReturn(window.sessionStorage);
  window.history.replaceState(window.history.state, '', route.path); // the code is single use; it still never stays in the address bar
  if (answer.kind === 'FAILED') {
    failure.value = answer.code;
    return;
  }
  try {
    await api('/api/integrations/linear/connection', { method: 'POST', body: { state: answer.state, code: answer.code } });
  } catch (error) {
    failure.value = problemCode(error);
    return;
  }
  pushToast({ kind: 'success', message: t('linear.connection.toast.connected') });
  await navigateTo(back.value, { replace: true });
});
</script>

<template>
  <main
    class="callback"
    data-part="linear-callback"
  >
    <UiState
      v-if="failure === undefined"
      kind="loading"
      :title="t('linear.callback.working')"
    />
    <template v-else>
      <UiState
        kind="error"
        :title="t('linear.callback.failed')"
        :description="t(problemMessageKey(failure, (key) => te(key)))"
        :code="failure"
      />
      <UiButton
        data-part="back"
        @click="goBack"
      >
        {{ t('linear.callback.back') }}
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
