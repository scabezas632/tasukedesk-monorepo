<script setup lang="ts">
import { computed, onScopeDispose, reactive, ref, shallowRef, watch } from 'vue';
import type {
  ConnectZendeskRequest,
  CurrentZendeskImportRun,
  MailboxList,
  StartedZendeskImportRun,
  ZendeskCatalog,
  ZendeskConnection,
  ZendeskConnectionStatus,
  ZendeskImportItemList,
  ZendeskImportRun,
  ZendeskImportSetup,
  ZendeskImportSetupStatus,
  ZendeskMapping,
} from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import UiButton from '../../../components/ui/UiButton.vue';
import UiState from '../../../components/ui/UiState.vue';
import ZendeskConnectStep from '../../../components/zendesk-import/ZendeskConnectStep.vue';
import ZendeskFinishStep from '../../../components/zendesk-import/ZendeskFinishStep.vue';
import ZendeskMappingStep from '../../../components/zendesk-import/ZendeskMappingStep.vue';
import ZendeskReport from '../../../components/zendesk-import/ZendeskReport.vue';
import ZendeskRunHistory from '../../../components/zendesk-import/ZendeskRunHistory.vue';
import ZendeskRunStep from '../../../components/zendesk-import/ZendeskRunStep.vue';
import { watchZendeskRun } from '../../../composables/useZendeskRun';
import { createPagedList } from '../../../utils/paged-list';
import type { PagedList } from '../../../utils/paged-list';
import { platformScreenState } from '../../../utils/platform-screen';
import { problemCode } from '../../../utils/problem';
import { pushToast } from '../../../utils/toasts';
import { availableSteps, initialStep, isMigrationFinished, isRunActive, RUN_POLL_MS, runKind, WIZARD_STEPS, zendeskProblemText } from '../../../utils/zendesk-import';
import type { MappingTargets, RunKind, WizardFacts, WizardStep, ZendeskItemRow } from '../../../utils/zendesk-import';

const { t, te } = useI18n();
const api = useApi();
useHead({ title: () => t('zendeskImport.title') });

// ADR-0079 §1: the import belongs to the organization (single and hosted mode alike) and only its administrator (TENANT_ADMIN) runs it. Nothing is asked of the API for anyone
// else, and the API still decides every call. §5: the wizard's state lives in the API, so the page derives its step from what the API keeps, and resumes an active run.
const { me, agent } = useWorkspace();
const entitled = computed(() => agent.value?.platformAdmin === true);
const connectionRead = useAsyncData('zendesk-connection', () => (entitled.value ? api<ZendeskConnectionStatus>('/api/imports/zendesk/connection') : Promise.resolve(null)), { watch: [entitled] });
const setupRead = useAsyncData('zendesk-setup', () => (entitled.value ? api<ZendeskImportSetupStatus>('/api/imports/zendesk/setup') : Promise.resolve(null)), { watch: [entitled] });
const connection = computed<ZendeskConnection | null>(() => connectionRead.data.value?.connection ?? null);
const setup = computed<ZendeskImportSetup | null>(() => setupRead.data.value?.setup ?? null);

const run = ref<ZendeskImportRun | null>(null);
const runRead = ref<'pending' | 'ready' | 'error'>('pending');
const runError = ref<unknown>();
const resumedFromRunId = ref<string | null>(null);
const runs = createPagedList<ZendeskImportRun>({ api: (url) => api(url), url: '/api/imports/zendesk/runs', limit: 10 });
const watcher = watchZendeskRun(
  () => api<CurrentZendeskImportRun>('/api/imports/zendesk/runs/current').then((answer) => answer.run),
  (next) => {
    const ended = isRunActive(run.value) && !isRunActive(next);
    run.value = next;
    runRead.value = 'ready';
    if (selectedRunId.value === null && next !== null) selectedRunId.value = next.id;
    if (ended) {
      void runs.reload();
      if (next !== null && next.id === selectedRunId.value) void items.value?.reload();
    }
  },
  {
    intervalMs: RUN_POLL_MS,
    onError: (error) => {
      if (runRead.value === 'pending') {
        runRead.value = 'error';
        runError.value = error;
      }
    },
  },
);
onScopeDispose(() => watcher.stop());
watch(
  entitled,
  (yes) => {
    if (!yes) return;
    void watcher.refresh();
    void runs.load({});
  },
  { immediate: true },
);

const hasCompletedImport = computed(() => [run.value, ...runs.state.items].some((candidate) => candidate !== null && !candidate.dryRun && candidate.state === 'COMPLETED'));
const facts = computed<WizardFacts>(() => ({ connection: connection.value, setup: setup.value, run: run.value, hasCompletedImport: hasCompletedImport.value }));
// Loaded once every read has answered; a read again after a change keeps what is on screen meanwhile (the data stays while it is on its way).
const answered = (value: unknown): boolean => value !== null && value !== undefined;
const loaded = computed(() => answered(connectionRead.data.value) && answered(setupRead.data.value) && runRead.value === 'ready');
const available = computed(() => availableSteps(facts.value));
const finished = computed(() => isMigrationFinished(facts.value));
const chosen = ref<WizardStep | undefined>();
const step = computed<WizardStep>(() => (chosen.value !== undefined && available.value.includes(chosen.value) ? chosen.value : initialStep(facts.value)));
const activeKind = computed<RunKind | undefined>(() => (run.value !== null && isRunActive(run.value) ? runKind(run.value) : undefined));
const reopen = (): void => {
  chosen.value = initialStep(facts.value);
};
// The step the page opens on is decided once, when the API has answered: a run that ends while it is watched does not move the page away from it.
watch(loaded, (ready) => {
  if (ready && chosen.value === undefined) reopen();
});

const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: me.status.value === 'pending' && agent.value === undefined,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: failure(connectionRead.error.value) ?? failure(setupRead.error.value) ?? (runRead.value === 'error' ? (failure(runError.value) ?? 'UNKNOWN') : undefined),
    dataReady: loaded.value,
  }),
);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), ...(entitled.value ? [connectionRead.refresh(), setupRead.refresh(), watcher.refresh()] : [])]);

// A change: the busy flag, the toast of its outcome by the code of the problem (never its text), and the reads that follow it.
const busy = ref(false);
async function act<T>(call: () => Promise<T>, success: (answer: T) => string, after: () => Promise<unknown> = () => Promise.resolve()): Promise<boolean> {
  busy.value = true;
  try {
    const answer = await call();
    pushToast({ kind: 'success', message: success(answer) });
  } catch (error) {
    pushToast({ kind: 'error', message: zendeskProblemText(error, t, te) });
    return false;
  } finally {
    busy.value = false;
  }
  await after();
  return true;
}

// §2: the token goes to the BFF once and is never kept here.
async function connect(value: ConnectZendeskRequest): Promise<void> {
  if (await act(() => api('/api/imports/zendesk/connection', { method: 'PUT', body: value }), () => t('zendeskImport.toast.connected'), () => Promise.all([connectionRead.refresh(), setupRead.refresh()]))) reopen();
}
const test = (): Promise<boolean> =>
  act(
    () => api<ZendeskConnection>('/api/imports/zendesk/connection/test', { method: 'POST' }),
    (tested) => t('zendeskImport.toast.tested', { outcome: tested.lastTest === null ? t('zendeskImport.connect.neverTested') : t(`zendeskImport.connect.outcome.${tested.lastTest.outcome}`) }),
    () => connectionRead.refresh(),
  );
const disconnect = (): Promise<boolean> => act(() => api('/api/imports/zendesk/connection', { method: 'DELETE' }), () => t('zendeskImport.toast.disconnected'), () => connectionRead.refresh());

// §3: the mapping editor reads the Zendesk catalog, the products and the mailboxes only when it is open.
const onMap = computed(() => step.value === 'map' && loaded.value);
const catalog = useAsyncData('zendesk-catalog', () => (onMap.value ? api<ZendeskCatalog>('/api/imports/zendesk/catalog') : Promise.resolve(null)), { watch: [onMap], immediate: false });
const products = useAsyncData('zendesk-products', () => (onMap.value ? api<{ items: Array<{ id: string; name: string }> }>('/api/platform/products') : Promise.resolve(null)), { watch: [onMap], immediate: false });
const mailboxes = useAsyncData('zendesk-mailboxes', () => (onMap.value ? api<MailboxList>('/api/mailboxes') : Promise.resolve(null)), { watch: [onMap], immediate: false });
const mapReady = computed(() => catalog.data.value !== null && catalog.data.value !== undefined && products.data.value !== null && products.data.value !== undefined && mailboxes.data.value !== null && mailboxes.data.value !== undefined);
const mapError = computed(() => failure(catalog.error.value) ?? failure(products.error.value) ?? failure(mailboxes.error.value));
const retryMap = (): Promise<unknown> => Promise.all([catalog.refresh(), products.refresh(), mailboxes.refresh()]);
const targets = reactive<Record<string, MappingTargets | undefined>>({});
async function loadTargets(productId: string): Promise<void> {
  if (targets[productId]?.kind === 'ready' || targets[productId]?.kind === 'forbidden') return;
  try {
    const answer = await api<{ teams: Array<{ id: string; name: string }>; statuses: Array<{ id: string; name: string; category: string }> }>(`/api/imports/zendesk/products/${encodeURIComponent(productId)}/targets`);
    targets[productId] = { kind: 'ready', teams: answer.teams, statuses: answer.statuses };
  } catch (error) {
    targets[productId] = { kind: problemCode(error) === 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' ? 'forbidden' : 'unavailable' };
  }
}
const saveMapping = (mapping: ZendeskMapping): Promise<boolean> =>
  act(() => api('/api/imports/zendesk/setup', { method: 'PUT', body: { mapping } }), () => t('zendeskImport.map.toast.saved'), () => setupRead.refresh());
const importMapping = (file: unknown): Promise<boolean> =>
  act(() => api('/api/imports/zendesk/setup/import', { method: 'POST', body: file as Record<string, unknown> }), () => t('zendeskImport.map.toast.imported'), () => setupRead.refresh());

// §4–§6: the run of each step is the active one, else the newest of that kind.
const runOf = (kind: RunKind): ZendeskImportRun | null => (run.value !== null && runKind(run.value) === kind ? run.value : (runs.state.items.find((candidate) => runKind(candidate) === kind) ?? null));
async function start(kind: RunKind, options: { includeClosed: boolean }): Promise<void> {
  await act(
    () => api<StartedZendeskImportRun>('/api/imports/zendesk/runs', { method: 'POST', body: { dryRun: kind === 'preview', includeClosed: options.includeClosed } }),
    (started) => {
      resumedFromRunId.value = started.resumedFromRunId;
      run.value = started.run;
      selectedRunId.value = started.run.id;
      return t('zendeskImport.run.toast.started');
    },
    () => Promise.all([watcher.refresh(), runs.reload()]),
  );
}
const cancel = (): Promise<boolean> =>
  run.value === null ? Promise.resolve(false) : act(() => api(`/api/imports/zendesk/runs/${encodeURIComponent(run.value?.id ?? '')}/cancel`, { method: 'POST' }), () => t('zendeskImport.run.toast.cancelRequested'), () => watcher.refresh());
async function finish(): Promise<void> {
  if (await act(() => api('/api/imports/zendesk/finish', { method: 'POST' }), () => t('zendeskImport.finish.toast'), () => Promise.all([setupRead.refresh(), connectionRead.refresh(), runs.reload()]))) chosen.value = 'finish';
}

// §5: the report of the run chosen in the history (the current one by default), a page at a time, with its filters.
const selectedRunId = ref<string | null>(null);
const selectedRun = computed(() => (run.value?.id === selectedRunId.value ? run.value : (runs.state.items.find((candidate) => candidate.id === selectedRunId.value) ?? null)));
const outcome = ref('');
const reason = ref('');
const itemsApi = async <T,>(url: string): Promise<T> => {
  const page = await api<ZendeskImportItemList>(url);
  return { items: page.items.map((item) => ({ ...item, id: item.zendeskId })), nextCursor: page.nextCursor } as T;
};
const items = shallowRef<PagedList<ZendeskItemRow> | null>(null);
watch(
  selectedRunId,
  (id) => {
    outcome.value = '';
    reason.value = '';
    items.value = id === null ? null : createPagedList<ZendeskItemRow>({ api: itemsApi, url: `/api/imports/zendesk/runs/${encodeURIComponent(id)}/items`, limit: 25 });
    void items.value?.load({});
  },
  { immediate: true },
);
function filterItems(value: { outcome: string; reason: string }): void {
  outcome.value = value.outcome;
  reason.value = value.reason;
  void items.value?.load({ outcome: value.outcome, reason: value.reason });
}
const showsReport = computed(() => step.value === 'preview' || step.value === 'import' || step.value === 'cutover' || step.value === 'finish');
const brandCount = computed(() => Object.keys(setup.value?.mapping.brands ?? {}).length);
</script>

<template>
  <ConfigPage
    :title="t('zendeskImport.title')"
    :description="t('zendeskImport.description')"
    product-name=""
    audience="platform"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <div class="zd-page">
      <nav
        class="zd-steps"
        :aria-label="t('zendeskImport.stepsLabel')"
      >
        <ol>
          <li
            v-for="(name, index) in WIZARD_STEPS"
            :key="name"
          >
            <UiButton
              variant="quiet"
              class="zd-steps__step"
              :data-part="`step-${name}`"
              :disabled="!available.includes(name)"
              :aria-current="name === step ? 'step' : undefined"
              @click="chosen = name"
            >
              <span
                class="zd-steps__number"
                aria-hidden="true"
              >{{ index + 1 }}</span>
              {{ t(`zendeskImport.steps.${name}`) }}
            </UiButton>
          </li>
        </ol>
      </nav>

      <p
        v-if="activeKind !== undefined && activeKind !== step && run !== null"
        class="zd-page__active"
        data-part="zendesk-active-run"
      >
        <span>{{ t('zendeskImport.activeRun.text', { kind: t(`zendeskImport.run.kind.${activeKind}`), state: t(`zendeskImport.run.state.${run.state}`) }) }}</span>
        <UiButton
          variant="link"
          @click="chosen = activeKind"
        >
          {{ t('zendeskImport.activeRun.show') }}
        </UiButton>
      </p>

      <ZendeskConnectStep
        v-if="step === 'connect'"
        :connection="connection"
        :finished="finished"
        :busy="busy"
        @connect="connect"
        @test="test"
        @disconnect="disconnect"
      />

      <template v-else-if="step === 'map'">
        <UiState
          v-if="mapError !== undefined"
          kind="error"
          :title="t('zendeskImport.map.catalogError')"
          :code="mapError"
        >
          <template #actions>
            <UiButton
              variant="secondary"
              @click="retryMap"
            >
              {{ t('common.retry') }}
            </UiButton>
          </template>
        </UiState>
        <UiState
          v-else-if="!mapReady"
          kind="loading"
          :title="t('zendeskImport.map.loading')"
        />
        <ZendeskMappingStep
          v-else-if="catalog.data.value && products.data.value && mailboxes.data.value"
          :key="setup?.updatedAt ?? 'none'"
          :catalog="catalog.data.value"
          :mapping="setup?.mapping ?? null"
          :saved-at="setup?.updatedAt ?? null"
          :products="products.data.value.items"
          :mailboxes="mailboxes.data.value.items"
          :targets="targets"
          :busy="busy"
          @need-targets="loadTargets"
          @save="saveMapping"
          @import-file="importMapping"
        />
      </template>

      <ZendeskRunStep
        v-else-if="step === 'preview' || step === 'import' || step === 'cutover'"
        :key="step"
        :kind="step"
        :run="runOf(step)"
        :resumed-from-run-id="run !== null && runOf(step)?.id === run.id ? resumedFromRunId : null"
        :other-active="activeKind !== undefined && activeKind !== step"
        :can-start="step !== 'cutover' || hasCompletedImport"
        :busy="busy"
        @start="(options) => start(step as RunKind, options)"
        @cancel="cancel"
      />

      <ZendeskFinishStep
        v-else-if="step === 'finish'"
        :finished-at="finished ? (setup?.finishedAt ?? null) : null"
        :can-finish="activeKind === undefined"
        :brand-count="brandCount"
        :busy="busy"
        @finish="finish"
      />

      <template v-if="showsReport">
        <ZendeskReport
          v-if="selectedRun !== null && items !== null"
          :run="selectedRun"
          :items="items.state"
          :outcome="outcome"
          :reason="reason"
          @filter="filterItems"
          @load-more="items.loadMore()"
          @retry="items.load()"
        />
        <ZendeskRunHistory
          :runs="runs.state"
          :selected-id="selectedRunId"
          @select="(id) => (selectedRunId = id)"
          @load-more="runs.loadMore()"
          @retry="runs.load()"
        />
      </template>
    </div>
  </ConfigPage>
</template>

<style scoped>
.zd-page {
  display: grid;
  gap: var(--space-4);
}

.zd-steps ol {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.zd-steps__step {
  gap: var(--space-2);
}

.zd-steps__step[aria-current='step'] {
  font-weight: 700;
  background: var(--color-selected);
}

.zd-steps__number {
  display: inline-grid;
  place-items: center;
  width: 1.5rem;
  height: 1.5rem;
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
  border: 1px solid currentcolor;
  border-radius: 50%;
}

.zd-page__active {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-2) var(--space-3);
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-sm);
}
</style>
