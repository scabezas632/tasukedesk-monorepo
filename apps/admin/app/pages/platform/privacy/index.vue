<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { OpenPersonalDataRequestRequest, PersonalDataRequest, PersonalDataRequestOpened } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import ConfigPageAction from '../../../components/config/ConfigPageAction.vue';
import RegisterRequestDialog from '../../../components/privacy/RegisterRequestDialog.vue';
import type { RegisterOutcome } from '../../../components/privacy/RegisterRequestDialog.vue';
import RequestTable from '../../../components/privacy/RequestTable.vue';
import QueueMore from '../../../components/queue/QueueMore.vue';
import UiButton from '../../../components/ui/UiButton.vue';
import UiNotice from '../../../components/ui/UiNotice.vue';
import UiState from '../../../components/ui/UiState.vue';
import UiTabs from '../../../components/ui/UiTabs.vue';
import { useNow } from '../../../composables/useNow';
import { usePolling } from '../../../composables/usePolling';
import { PRIVACY_HOME } from '../../../utils/applications';
import { createPagedList } from '../../../utils/paged-list';
import { requestPath } from '../../../utils/privacy-requests';
import { problemCode, problemField } from '../../../utils/problem';
import { pushToast } from '../../../utils/toasts';

/** ADR-0191 §1: what people ask about their own data. Only for who is a privacy officer, which administering the organization does not give; the API is the one that decides. */
const CLOSED_TAB = 'closed';
const { t } = useI18n();
useHead({ title: () => t('privacy.title') });
const api = useApi();
const route = useRoute();
const router = useRouter();
const now = useNow();
const { me, agent } = useWorkspace();
const allowed = computed(() => agent.value?.privacyOfficer === true);

const tabs = computed(() => ['open', CLOSED_TAB].map((id) => ({ id, label: t(`privacy.tabs.${id}`) })));
const closed = computed(() => route.query.tab === CLOSED_TAB);
const lists = { OPEN: createPagedList<PersonalDataRequest>({ api, url: '/api/privacy/requests', limit: 30 }), CLOSED: createPagedList<PersonalDataRequest>({ api, url: '/api/privacy/requests', limit: 30 }) };
const state = computed(() => (closed.value ? 'CLOSED' : 'OPEN'));
const list = computed(() => lists[state.value]);
watch(
  [allowed, state],
  () => {
    if (allowed.value && list.value.state.status === 'idle') void list.value.load({ state: state.value });
  },
  { immediate: true },
);
/** A deadline and an erasure move by themselves. Whoever scrolled down keeps what they read. */
usePolling(() => {
  if (allowed.value && list.value.state.status === 'ready' && list.value.state.items.length <= 30) void list.value.reload();
}, 60_000);
/** It replaces the address instead of adding to the history: «back» leaves the page. */
const select = (id: string): void => void router.replace({ path: PRIVACY_HOME, query: id === CLOSED_TAB ? { tab: id } : {} });

const screen = computed(() => {
  if (agent.value === undefined) return me.error.value ? ({ state: 'error', code: problemCode(me.error.value) } as const) : ({ state: 'loading' } as const);
  if (!allowed.value) return { state: 'forbidden' } as const;
  const { status, error } = list.value.state;
  return status === 'error' ? ({ state: 'error', code: problemCode(error) } as const) : ({ state: status === 'ready' ? 'ready' : 'loading' } as const);
});
const retry = (): void => {
  if (agent.value === undefined) void me.refresh();
  else void list.value.load();
};
const paging = computed(() => {
  const { nextCursor, loadingMore, loadMoreError } = list.value.state;
  return { hasMore: nextCursor !== null, loadingMore, refreshing: false, loadMoreError };
});
const requests = computed(() => list.value.state.items as readonly PersonalDataRequest[]);

const registering = ref(false);
async function register(body: OpenPersonalDataRequestRequest): Promise<RegisterOutcome> {
  try {
    const { id, number } = await api<PersonalDataRequestOpened>('/api/privacy/requests', { method: 'POST', body: body as unknown as Record<string, unknown> });
    pushToast({ kind: 'success', message: t('privacy.toast.opened', { number }) });
    void router.push(requestPath(id));
    return { ok: true };
  } catch (failure) {
    return { ok: false, code: problemCode(failure), field: problemField(failure) };
  }
}
</script>

<template>
  <ConfigPage
    :title="t('privacy.title')"
    :description="t('privacy.description')"
    product-name=""
    audience="platform"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    :forbidden="{ title: t('privacy.forbidden.title'), text: t('privacy.forbidden.text') }"
    @retry="retry"
  >
    <template
      v-if="allowed"
      #controls
    >
      <UiTabs
        :tabs="tabs"
        :model-value="closed ? CLOSED_TAB : 'open'"
        :label="t('privacy.tabs.label')"
        @update:model-value="select"
      />
    </template>
    <ConfigPageAction>
      <UiButton
        data-part="register-request"
        @click="registering = true"
      >
        {{ t('privacy.register') }}
      </UiButton>
    </ConfigPageAction>
    <div
      class="requests"
      role="tabpanel"
      :aria-label="t(closed ? 'privacy.tabs.closed' : 'privacy.tabs.open')"
    >
      <UiNotice
        v-if="list.state.stale"
        tone="warning"
      >
        {{ t('inbox.stale') }}
      </UiNotice>
      <UiState
        v-if="requests.length === 0"
        kind="empty"
        :title="t(closed ? 'privacy.none.closedTitle' : 'privacy.none.openTitle')"
        :description="t(closed ? 'privacy.none.closed' : 'privacy.none.open')"
      />
      <template v-else>
        <UiNotice
          v-if="closed"
          tone="fact"
          silent
        >
          {{ t('privacy.none.closed') }}
        </UiNotice>
        <RequestTable
          :requests="requests"
          :closed="closed"
          :now="now"
        />
        <QueueMore
          :list="paging"
          @load-more="list.loadMore()"
        />
      </template>
    </div>
    <RegisterRequestDialog
      :open="registering"
      :now="now"
      :submit="register"
      @close="registering = false"
    />
  </ConfigPage>
</template>

<style scoped>
.requests {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}
</style>
