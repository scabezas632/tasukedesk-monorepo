<script setup lang="ts">
import { computed, ref } from 'vue';
import type { TicketSearchEngineView, TicketSearchEngineViewEngine } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import TicketSearchEnginePanel from '../../components/platform/TicketSearchEnginePanel.vue';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';

const { t, te } = useI18n();
const api = useApi();
useHead({ title: () => t('ticketSearch.title') });

// ADR-0082 §2: the organization's ticket search engine, chosen by its administrator (TENANT_ADMIN) in single and hosted mode alike.
// Nothing is asked of the API for anyone else, and the API still decides the read and the choice.
const { me, agent, organizationPending } = useWorkspace();
const entitled = computed(() => agent.value?.platformAdmin === true);

const engine = useAsyncData('ticket-search-engine', () => (entitled.value ? api<TicketSearchEngineView>('/api/ticket-search/engine') : Promise.resolve(null)), { watch: [entitled] });

const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: (me.status.value === 'pending' && agent.value === undefined) || organizationPending.value,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: failure(engine.error.value),
    dataReady: engine.data.value !== null && engine.data.value !== undefined,
  }),
);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), entitled.value ? engine.refresh() : undefined]);

const saving = ref(false);
async function choose(chosen: TicketSearchEngineViewEngine): Promise<void> {
  saving.value = true;
  try {
    // The answer is the view after the choice (the state of the Atlas index included), so it replaces the one on screen without another read.
    engine.data.value = await api<TicketSearchEngineView>('/api/ticket-search/engine', { method: 'PUT', body: { engine: chosen } });
    pushToast({ kind: 'success', message: t('ticketSearch.toast.saved') });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <ConfigPage
    :title="t('ticketSearch.title')"
    :description="t('ticketSearch.description')"
    product-name=""
    audience="platform"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <div
      v-if="engine.data.value"
      data-part="search-engine"
    >
      <TicketSearchEnginePanel
        :view="engine.data.value"
        :busy="saving"
        @choose="choose"
      />
    </div>
  </ConfigPage>
</template>
