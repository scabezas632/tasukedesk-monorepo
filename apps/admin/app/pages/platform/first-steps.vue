<script setup lang="ts">
import { computed, ref } from 'vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import FirstStepsPanel from '../../components/installation/FirstStepsPanel.vue';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';

const { t, te } = useI18n();
const api = useApi();
useHead({ title: () => t('firstSteps.title') });

// SP-13d: the organization's administrator of a self-hosted installation only; the API decides every call (and answers 404 in hosted mode).
const { me, agent, organizationPending } = useWorkspace();
const { entitled, steps } = useFirstSteps();
const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: (me.status.value === 'pending' && agent.value === undefined) || organizationPending.value,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: failure(steps.error.value),
    dataReady: steps.data.value !== null && steps.data.value !== undefined,
  }),
);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), entitled.value ? steps.refresh() : undefined]);

const busy = ref(false);
async function act(run: () => Promise<unknown>, success: string): Promise<void> {
  busy.value = true;
  try {
    await run();
    pushToast({ kind: 'success', message: success });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
  } finally {
    busy.value = false;
    await steps.refresh();
  }
}
const enableJit = (providerId: string, domain: string): Promise<void> =>
  act(() => api('/api/installation/first-steps/just-in-time', { method: 'POST', body: { providerId } }), t('firstSteps.jit.enabled', { domain }));
const dismiss = (): Promise<void> => act(() => api('/api/installation/first-steps/dismissal', { method: 'POST' }), t('firstSteps.toast.dismissed'));
</script>

<template>
  <ConfigPage
    :title="t('firstSteps.title')"
    :description="t('firstSteps.description')"
    product-name=""
    audience="platform"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <p
      v-if="steps.data.value?.dismissed"
      data-part="dismissed"
    >
      {{ t('firstSteps.dismissed') }}
    </p>
    <FirstStepsPanel
      v-else-if="steps.data.value"
      :steps="steps.data.value"
      :busy="busy"
      @enable-jit="enableJit"
      @dismiss="dismiss"
    />
  </ConfigPage>
</template>
