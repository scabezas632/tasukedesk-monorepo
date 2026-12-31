<script setup lang="ts">
import { computed, ref } from 'vue';
import type { FoundPerson } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import ConfigPageAction from '../../../components/config/ConfigPageAction.vue';
import ErasureCard from '../../../components/privacy/ErasureCard.vue';
import ExternalCard from '../../../components/privacy/ExternalCard.vue';
import PersonCard from '../../../components/privacy/PersonCard.vue';
import RequestDialog from '../../../components/privacy/RequestDialog.vue';
import type { Asked } from '../../../components/privacy/RequestDialog.vue';
import RequestSummaryCard from '../../../components/privacy/RequestSummaryCard.vue';
import RunCard from '../../../components/privacy/RunCard.vue';
import TextsCard from '../../../components/privacy/TextsCard.vue';
import UiButton from '../../../components/ui/UiButton.vue';
import UiNotice from '../../../components/ui/UiNotice.vue';
import { useKeptPage } from '../../../composables/useBulletins';
import { useNow } from '../../../composables/useNow';
import { usePolling } from '../../../composables/usePolling';
import { usePrivacyRequest } from '../../../composables/usePrivacyRequest';
import { PRIVACY_HOME } from '../../../utils/applications';
import { hasPreview, isPreparing, missingOf, titleOf } from '../../../utils/privacy-requests';
import { problemCode } from '../../../utils/problem';

/** ADR-0191: one request, from who asked to its proof. Its title and its address have its number, never who the person is. */
const { t, locale } = useI18n();
const route = useRoute();
const api = useApi();
const now = useNow();
const { agent } = useWorkspace();
const id = String(route.params.id);
const allowed = computed(() => agent.value?.privacyOfficer === true);
const { request: read, preview, submit, act } = usePrivacyRequest(id, () => allowed.value);
const request = computed(() => read.data.value ?? undefined);
const title = computed(() => (request.value ? titleOf(request.value, t) : t('privacy.title')));
useHead({ title: () => title.value });

const page = useKeptPage(read);
const state = computed(() => (agent.value !== undefined && !allowed.value ? 'forbidden' : page.state.value));
const stale = computed(() => page.stale.value || (preview.error.value !== undefined && preview.data.value != null));
const previewCode = computed(() => (preview.error.value === undefined ? undefined : problemCode(preview.error.value)));
/** The erasure goes by itself, and the open tickets are closed by others. */
usePolling(() => {
  void read.refresh();
  if (preview.data.value?.blocked) void preview.refresh();
}, 30_000);

const erases = computed(() => request.value?.kind === 'ERASURE');
const open = computed(() => request.value !== undefined && request.value.outcome === null);
const preparing = computed(() => request.value !== undefined && isPreparing(request.value));
const answerable = computed(() => open.value && (!erases.value || request.value!.run?.finishedAt != null));
const personMode = computed(() => (!erases.value ? 'search' : preparing.value ? 'mark' : 'read'));
const missing = computed(() => (request.value && (preparing.value || answerable.value) ? missingOf(request.value, preview.data.value) : []));
const missingWords = computed(() => {
  const list = missing.value.map(({ what, count }) => t(`privacy.missing.${what}`, { count: count ?? 0 }, count ?? 1));
  return t(preparing.value ? 'privacy.missing.confirm' : 'privacy.missing.answer', { list: new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(list) });
});
/** Whoever only attends requests opens no ticket. */
const readsTickets = computed(() => (agent.value?.memberships.length ?? 0) > 0);

const asked = ref<Asked>();
const search = (text: string): Promise<FoundPerson> => api<FoundPerson>(`/api/privacy/requests/${encodeURIComponent(id)}/person-search`, { method: 'POST', body: text === '' ? {} : { text } });
</script>

<template>
  <ConfigPage
    :title="title"
    product-name=""
    audience="platform"
    :state="state"
    :code="page.code.value"
    :forbidden="{ title: t('privacy.forbidden.title'), text: t('privacy.forbidden.text') }"
    :breadcrumb="{ label: t('privacy.title'), to: PRIVACY_HOME }"
    @retry="page.retry"
  >
    <div
      v-if="request"
      class="request"
    >
      <ConfigPageAction>
        <UiButton
          v-if="open && request.run === null"
          variant="secondary"
          data-part="reject"
          @click="asked = { what: 'reject' }"
        >
          {{ t('privacy.actions.reject') }}
        </UiButton>
        <UiButton
          v-if="preparing"
          data-part="confirm-erasure"
          :disabled="!preview.data.value || missing.length > 0"
          @click="asked = { what: 'confirm' }"
        >
          {{ t('privacy.actions.confirm') }}
        </UiButton>
        <UiButton
          v-if="answerable"
          data-part="answer"
          :disabled="missing.length > 0"
          @click="asked = { what: 'answer' }"
        >
          {{ t('privacy.actions.answer') }}
        </UiButton>
      </ConfigPageAction>
      <UiNotice
        v-if="stale"
        tone="warning"
        data-part="stale"
      >
        {{ t('inbox.stale') }}
      </UiNotice>
      <UiNotice
        v-if="missing.length > 0"
        tone="fact"
        silent
        data-part="missing"
      >
        {{ missingWords }}
      </UiNotice>
      <UiNotice
        v-if="open && !erases"
        tone="fact"
        silent
      >
        {{ t('privacy.byHand') }}
      </UiNotice>
      <RequestSummaryCard
        :request="request"
        :now="now"
        :reads-tickets="readsTickets"
        @ask="(what) => (asked = { what })"
      />
      <RunCard
        v-if="request.run"
        :run="request.run"
        :now="now"
        :closed="!open"
        :act="act"
        @cancel="asked = { what: 'cancel' }"
      />
      <PersonCard
        v-if="open && (!erases || (hasPreview(request) && preview.data.value))"
        :key="personMode"
        :mode="personMode"
        :preview="preview.data.value"
        :act="act"
        :search="search"
      />
      <ErasureCard
        v-if="hasPreview(request)"
        :preview="preview.data.value"
        :code="previewCode"
        :locked="!preparing"
        :reads-tickets="readsTickets"
        :act="act"
        @keep="({ id: ticketId, number }) => (asked = { what: 'keep', ticketId, number })"
        @retry="preview.refresh()"
      />
      <TextsCard
        v-if="preview.data.value && preview.data.value.mentions.length > 0"
        :preview="preview.data.value"
        :locked="!preparing"
        :act="act"
      />
      <ExternalCard
        v-if="erases && (preview.data.value || request.run)"
        :run="request.run"
        :preview="preview.data.value"
        :closed="!open"
        :act="act"
      />
      <RequestDialog
        :asked="asked"
        :request="request"
        :preview="preview.data.value"
        :submit="submit"
        @close="asked = undefined"
      />
    </div>
  </ConfigPage>
</template>

<style scoped>
.request {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
}
</style>
