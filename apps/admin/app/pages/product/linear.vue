<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { LinearProductLink, LinearProductLinkState, LinearProjectList, LinearTeamList, LinearWorkflowStateList } from '@tasuke/sdk';
import ConfigDialog from '../../components/config/ConfigDialog.vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import LinearStatesTab from '../../components/linear/LinearStatesTab.vue';
import LinearSyncTab from '../../components/linear/LinearSyncTab.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiNotice from '../../components/ui/UiNotice.vue';
import UiState from '../../components/ui/UiState.vue';
import UiTabs from '../../components/ui/UiTabs.vue';
import { linkDraftOf, statesBody, syncBody } from '../../utils/linear';
import type { LinearLinkDraft } from '../../utils/linear';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';

/**
 * The product's «Linear» page (ADR-0124 §1, §3, §4, §6), for its PRODUCT_ADMIN: «Sincronización» (team, project, what a Linear comment becomes, what goes to Linear) and «Estados» (the two
 * status tables), each saving the whole link through the same PUT with the other tab's values as they were saved. «Desvincular el producto» sits outside the tabs. The organization's
 * connection is not readable here (its administrator's): a lookup refused as not connected, revoked or too large is said in words instead of the form.
 */
const { t, te } = useI18n();
const api = useApi();
const { productId, productName, administers, directory, state: baseState, code: baseCode, retry } = useConfigScreen();
useHead({ title: () => t('linear.product.title') });

const asks = computed(() => administers.value && productId.value !== undefined);
const link = useAsyncData(
  () => `linear-link-${productId.value ?? 'none'}`,
  () => (asks.value ? api<LinearProductLinkState>(`/api/products/${productId.value ?? ''}/linear`) : Promise.resolve(null)),
  { watch: [productId, asks] },
);
const teams = useAsyncData(
  () => `linear-teams-${productId.value ?? 'none'}`,
  () => (asks.value ? api<LinearTeamList>('/api/integrations/linear/teams') : Promise.resolve(null)),
  { watch: [productId, asks] },
);
const saved = computed<LinearProductLink | null>(() => link.data.value?.link ?? null);

const draft = ref<LinearLinkDraft>(linkDraftOf(null));
watch(saved, (value) => (draft.value = linkDraftOf(value)), { immediate: true });

const draftTeam = computed(() => draft.value.teamId);
const projects = useAsyncData(
  () => `linear-projects-${draftTeam.value}`,
  () => (asks.value && draftTeam.value !== '' ? api<LinearProjectList>(`/api/integrations/linear/teams/${encodeURIComponent(draftTeam.value)}/projects`) : Promise.resolve(null)),
  { watch: [draftTeam] },
);
// The tables map the states of the SAVED team: a team chosen and not saved yet has none of its own here.
const savedTeam = computed(() => saved.value?.team.id ?? '');
const states = useAsyncData(
  () => `linear-states-${savedTeam.value}`,
  () => (asks.value && savedTeam.value !== '' ? api<LinearWorkflowStateList>(`/api/integrations/linear/teams/${encodeURIComponent(savedTeam.value)}/states`) : Promise.resolve(null)),
  { watch: [savedTeam] },
);

const lookupCode = computed(() => {
  const failure = teams.error.value ?? states.error.value ?? projects.error.value;
  return failure === undefined || failure === null ? undefined : problemCode(failure);
});
/**
 * Why the form cannot be offered, only for a confirmed state of the connection: the organization is not connected, Linear revoked it, or the workspace is too large to list. Any
 * other failure of a lookup (Linear unavailable, a network error) keeps the form and is said with a retry (review t9g).
 */
const CONFIRMED: Readonly<Record<string, string>> = { LINEAR_NOT_CONNECTED: 'linear.product.notConnected', LINEAR_CONNECTION_REVOKED: 'linear.product.revoked', LINEAR_LOOKUP_TOO_LARGE: 'linear.product.tooLarge' };
const unavailable = computed(() => (lookupCode.value === undefined ? undefined : CONFIRMED[lookupCode.value]));
const lookupFailure = computed(() => (lookupCode.value !== undefined && unavailable.value === undefined ? lookupCode.value : undefined));
const retryLookups = (): Promise<unknown> => Promise.all([teams.refresh(), projects.refresh(), states.refresh()]);

const linkFailure = computed(() => (link.error.value === undefined || link.error.value === null ? undefined : problemCode(link.error.value)));
const state = computed(() => (baseState.value !== 'ready' ? baseState.value : linkFailure.value !== undefined ? 'error' : link.data.value ? 'ready' : 'loading'));
const code = computed(() => baseCode.value ?? linkFailure.value);

const tab = ref<'sync' | 'states'>('sync');
const tabs = computed(() => [
  { id: 'sync', label: t('linear.product.tabs.sync') },
  { id: 'states', label: t('linear.product.tabs.states') },
]);
const selectTab = (id: string): void => void (tab.value = id === 'states' ? 'states' : 'sync');

const say = (error: unknown): void => void pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
const busy = ref<'sync' | 'states' | 'unlink'>();

async function put(body: ReturnType<typeof syncBody>): Promise<LinearProductLink | null | undefined> {
  const answer = await api<LinearProductLinkState>(`/api/products/${productId.value ?? ''}/linear`, { method: 'PUT', body });
  link.data.value = answer;
  return answer.link;
}

/** Saves «Sincronización»; the unsaved rows of «Estados» stay in the draft while the team is the same. One save at a time: each PUT carries the other tab as saved. */
async function saveSync(): Promise<void> {
  if (busy.value !== undefined) return;
  const before = draft.value;
  busy.value = 'sync';
  try {
    const next = await put(syncBody(before, saved.value));
    const sameTeam = next?.team.id === before.teamId && Object.keys(before.fromLinear).length + Object.keys(before.toLinear).length > 0;
    if (next && sameTeam) draft.value = { ...linkDraftOf(next), fromLinear: before.fromLinear, toLinear: before.toLinear };
    pushToast({ kind: 'success', message: t('linear.product.toast.saved') });
  } catch (error) {
    say(error);
  } finally {
    busy.value = undefined;
  }
}

/** Saves «Estados»; the unsaved fields of «Sincronización» stay in the draft. */
async function saveStates(): Promise<void> {
  const current = saved.value;
  if (current === null || busy.value !== undefined) return;
  const before = draft.value;
  busy.value = 'states';
  // Only the rows the tables show: an archived status or a state the team no longer has is never saved again unseen (review t9f).
  const shown = { stateIds: (states.data.value?.states ?? []).map((state) => state.id), statusIds: directory.value.statuses.filter((status) => !status.archived).map((status) => status.id) };
  try {
    const next = await put(statesBody(before, current, shown));
    if (next) draft.value = { ...linkDraftOf(next), teamId: before.teamId, projectId: before.projectId, commentMode: before.commentMode, publicMessages: before.publicMessages, internalNotes: before.internalNotes };
    pushToast({ kind: 'success', message: t('linear.product.toast.statesSaved') });
  } catch (error) {
    say(error);
  } finally {
    busy.value = undefined;
  }
}

const confirmingUnlink = ref(false);
async function unlink(): Promise<void> {
  if (busy.value !== undefined) return;
  busy.value = 'unlink';
  try {
    await api(`/api/products/${productId.value ?? ''}/linear`, { method: 'DELETE' });
    confirmingUnlink.value = false;
    link.data.value = { linked: false, link: null };
    pushToast({ kind: 'success', message: t('linear.product.toast.unlinked') });
  } catch (error) {
    say(error);
  } finally {
    busy.value = undefined;
  }
}

const description = computed(() => (productName.value === '' ? t('linear.product.descriptionNoName') : t('linear.product.description', { product: productName.value })));
const reload = (): Promise<unknown> => Promise.all([retry(), link.refresh(), teams.refresh()]);
</script>

<template>
  <ConfigPage
    section="channels"
    :title="t('linear.product.title')"
    :description="description"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="reload"
  >
    <div
      v-if="productId && link.data.value"
      class="linear-product"
    >
      <UiNotice
        v-if="saved?.workspaceMismatch"
        tone="warning"
        data-part="linear-mismatch"
      >
        {{ t('linear.product.mismatch') }}
      </UiNotice>
      <UiNotice
        v-if="unavailable"
        tone="warning"
        data-part="linear-unavailable"
      >
        {{ t(unavailable) }}
      </UiNotice>
      <div
        v-if="!unavailable && lookupFailure"
        class="linear-product__failed"
        data-part="linear-lookup-failed"
      >
        <UiState
          kind="error"
          compact
          :title="t('linear.product.lookupFailed')"
          :code="lookupFailure"
        />
        <UiButton
          variant="secondary"
          data-part="linear-lookup-retry"
          @click="retryLookups"
        >
          {{ t('linear.product.retry') }}
        </UiButton>
      </div>
      <template v-if="!unavailable && teams.data.value">
        <UiTabs
          :model-value="tab"
          :tabs="tabs"
          :label="t('linear.product.tabs.label')"
          @update:model-value="selectTab"
        />
        <section
          v-if="tab === 'sync'"
          class="linear-product__panel"
          role="tabpanel"
          :aria-label="t('linear.product.tabs.sync')"
        >
          <LinearSyncTab
            :draft="draft"
            :teams="teams.data.value.teams"
            :projects="projects.data.value?.projects ?? []"
            :product-name="productName"
            :saved-team-id="saved?.team.id"
            :busy="busy === 'sync'"
            @update="(next) => (draft = next)"
            @save="saveSync"
          />
        </section>
        <section
          v-else
          class="linear-product__panel"
          role="tabpanel"
          :aria-label="t('linear.product.tabs.states')"
        >
          <UiNotice
            v-if="saved === null"
            tone="info"
            data-part="linear-states-link-first"
          >
            {{ t('linear.states.linkFirst') }}
          </UiNotice>
          <LinearStatesTab
            v-else-if="states.data.value"
            :draft="draft"
            :states="states.data.value.states"
            :statuses="directory.statuses"
            :busy="busy === 'states'"
            @update="(next) => (draft = next)"
            @save="saveStates"
          />
        </section>
      </template>
      <section
        v-if="saved"
        class="linear-product__unlink"
        aria-labelledby="linear-unlink-title"
        data-part="linear-unlink-section"
      >
        <h2 id="linear-unlink-title">
          {{ t('linear.product.unlinkTitle') }}
        </h2>
        <p>{{ t('linear.product.unlinkText') }}</p>
        <UiButton
          variant="secondary"
          data-part="linear-unlink"
          :busy="busy === 'unlink'"
          @click="confirmingUnlink = true"
        >
          {{ t('linear.product.unlink') }}
        </UiButton>
      </section>
    </div>
    <ConfigDialog
      :open="confirmingUnlink"
      :title="t('linear.product.unlinkTitle')"
      :submit-label="t('linear.product.unlink')"
      :busy="busy === 'unlink'"
      data-part="linear-unlink-dialog"
      @submit="unlink"
      @close="confirmingUnlink = false"
    >
      <p>{{ t('linear.product.unlinkConfirm') }}</p>
    </ConfigDialog>
  </ConfigPage>
</template>

<style scoped>
.linear-product {
  display: grid;
  gap: var(--space-4);
}

.linear-product__failed {
  display: grid;
  gap: var(--space-3);
  justify-items: start;
}

.linear-product__panel {
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.linear-product__unlink {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  padding-top: var(--space-4);
  border-top: 1px solid var(--color-line);
}

.linear-product__unlink h2 {
  margin: 0;
  font-size: var(--text-md);
}

.linear-product__unlink p {
  margin: 0;
  color: var(--color-ink-muted);
}
</style>
