<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { FoundPerson, InternalTexts } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import ConfigPageAction from '../../../components/config/ConfigPageAction.vue';
import UnsavedChangesDialog from '../../../components/config/UnsavedChangesDialog.vue';
import CorrectDialog from '../../../components/privacy/CorrectDialog.vue';
import CorrectionCard from '../../../components/privacy/CorrectionCard.vue';
import DataFileCard from '../../../components/privacy/DataFileCard.vue';
import DisclosureCard from '../../../components/privacy/DisclosureCard.vue';
import ErasureCard from '../../../components/privacy/ErasureCard.vue';
import ExternalCard from '../../../components/privacy/ExternalCard.vue';
import FreezeCard from '../../../components/privacy/FreezeCard.vue';
import InternalTextsCard from '../../../components/privacy/InternalTextsCard.vue';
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
import { useUnsavedChanges } from '../../../composables/useUnsavedChanges';
import { PRIVACY_HOME } from '../../../utils/applications';
import { hasDisclosure, hasPreview, isForFile, isPreparing, isToCorrect, isToFreeze, missingForFile, missingForPerson, missingOf, titleOf } from '../../../utils/privacy-requests';
import type { ContactToCorrect, SubmitPrivacy } from '../../../utils/privacy-requests';
import { problemCode } from '../../../utils/problem';

/** ADR-0191: one request, from who asked to its proof. Its title and its address have its number, never who the person is. */
const { t, locale } = useI18n();
const route = useRoute();
const api = useApi();
const now = useNow();
const { agent } = useWorkspace();
const id = String(route.params.id);
const allowed = computed(() => agent.value?.privacyOfficer === true);
const { request: read, preview, disclosure, freeze, correction, submit, act } = usePrivacyRequest(id, () => allowed.value);
const request = computed(() => read.data.value ?? undefined);
const title = computed(() => (request.value ? titleOf(request.value, t) : t('privacy.title')));
useHead({ title: () => title.value });

const page = useKeptPage(read);
const state = computed(() => (agent.value !== undefined && !allowed.value ? 'forbidden' : page.state.value));
const stale = computed(() => page.stale.value || [preview, disclosure, freeze, correction].some(({ error, data }) => error.value !== undefined && data.value != null));
const codeOf = (error: unknown): string | undefined => (error === undefined ? undefined : problemCode(error));
/** The erasure goes by itself, and the open tickets are closed by others. */
usePolling(() => {
  void read.refresh();
  if (preview.data.value?.blocked) void preview.refresh();
  if (freeze.data.value != null) void freeze.refresh();
}, 30_000);
/** Most files are ready in seconds. */
usePolling(() => {
  if (request.value?.file?.state === 'PREPARING') void read.refresh();
}, 3_000);

const erases = computed(() => request.value?.kind === 'ERASURE');
const open = computed(() => request.value !== undefined && request.value.outcome === null);
const preparing = computed(() => request.value !== undefined && isPreparing(request.value));
/** Somebody asks to freeze their data, or to correct them (§5). */
const freezes = computed(() => request.value !== undefined && isToFreeze(request.value));
const corrects = computed(() => request.value !== undefined && isToCorrect(request.value));
const frozen = computed(() => request.value?.frozen ?? null);
const answerable = computed(() => open.value && (!erases.value || request.value!.run?.finishedAt != null) && (!freezes.value || frozen.value !== null));
/** Somebody asks to see their data, or to take them away. */
const forFile = computed(() => request.value !== undefined && isForFile(request.value));
const goal = computed(() => (forFile.value ? 'file' : freezes.value ? 'freeze' : corrects.value ? 'correct' : undefined));
const personMode = computed(() => {
  if (preparing.value || forFile.value || corrects.value || (freezes.value && frozen.value === null)) return 'mark';
  return erases.value || freezes.value ? 'read' : 'search';
});
const READS = { file: disclosure, freeze, correct: correction } as const;
const marked = computed(() => (goal.value === undefined ? preview : READS[goal.value]).data.value);
const missing = computed(() => (request.value && (preparing.value || answerable.value) ? missingOf(request.value, preview.data.value) : []));
/** A request may be answered without a file, never before its identity is checked: what is missing for the file is said while there is none. */
const beforeFile = computed(() => (request.value && hasDisclosure(request.value) ? missingForFile(request.value, disclosure.data.value) : []));
const beforeFreeze = computed(() => (request.value && open.value && freezes.value && frozen.value === null ? missingForPerson(request.value, freeze.data.value) : []));
const mayFreeze = computed(() => freeze.data.value != null && beforeFreeze.value.length === 0);
/** One that was attended by hand may be closed without correcting anything here. */
const beforeCorrect = computed(() => (request.value && open.value && corrects.value ? missingForPerson(request.value, correction.data.value) : []));
const mayPrepare = computed(() => disclosure.data.value != null && beforeFile.value.length === 0);
/** What is missing for the next step, and the words of that step. */
const said = computed(() => {
  const steps = [
    { words: 'privacy.missing.file', list: beforeFile.value },
    { words: 'privacy.missing.freeze', list: beforeFreeze.value },
    { words: 'privacy.missing.correct', list: beforeCorrect.value },
  ];
  return steps.find(({ list }) => list.length > 0) ?? { words: preparing.value ? 'privacy.missing.confirm' : 'privacy.missing.answer', list: missing.value };
});
const missingWords = computed(() => {
  const list = said.value.list.map(({ what, count }) => t(`privacy.missing.${what}`, { count: count ?? 0 }, count ?? 1));
  return t(said.value.words, { list: new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(list) });
});
/** Whoever only attends requests opens no ticket. */
const readsTickets = computed(() => (agent.value?.memberships.length ?? 0) > 0);

/**
 * What the person is told of the internal texts: it follows what is kept until somebody types, and asking for the file keeps it first, so that the file says what is on screen.
 * What was typed goes too when one of the marked is not the person after all, as what was kept does: it may be about that one.
 */
const extract = ref('');
watch(disclosure.data, (now, before) => {
  const contacts = new Set(now?.contacts.map(({ contactId }) => contactId));
  const someoneLeft = now != null && before != null && (before.contacts.some(({ contactId }) => !contacts.has(contactId)) || before.copyAddresses.some((address) => !now.copyAddresses.includes(address)));
  if (someoneLeft || extract.value === (before?.extract ?? '')) extract.value = now?.extract ?? '';
});
const unsavedExtract = computed(() => disclosure.data.value != null && extract.value !== disclosure.data.value.extract);
const unsaved = useUnsavedChanges(unsavedExtract, (to, from) => to.params.id !== from.params.id);
const submitAsked: SubmitPrivacy = async (action) => {
  if (action.kind === 'file' && unsavedExtract.value) {
    const kept = await submit({ kind: 'extract', text: extract.value });
    if (!kept.ok) return kept;
  }
  return submit(action);
};
const readInternal = (ticketId: string): Promise<InternalTexts> => api<InternalTexts>(`/api/privacy/requests/${encodeURIComponent(id)}/internal-texts/${encodeURIComponent(ticketId)}`);

const correcting = ref<ContactToCorrect>();
const asked = ref<Asked>();
/** Closing says whether somebody took the file: it is read again, because a download does not say so here. */
function askToClose(): void {
  asked.value = { what: 'answer' };
  void read.refresh();
}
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
          v-if="open && request.run === null && !frozen"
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
          :variant="(forFile && !request.file?.downloads) || (corrects && request.corrected.length === 0) ? 'secondary' : 'action'"
          :disabled="missing.length > 0"
          @click="askToClose"
        >
          {{ t('privacy.actions.answer') }}
        </UiButton>
        <UiButton
          v-if="open && forFile && request.file === null"
          data-part="prepare-file"
          :disabled="!mayPrepare"
          @click="asked = { what: 'file' }"
        >
          {{ t('privacy.actions.file') }}
        </UiButton>
        <UiButton
          v-if="open && freezes && !frozen"
          data-part="freeze-data"
          :disabled="!mayFreeze"
          @click="asked = { what: 'freeze' }"
        >
          {{ t('privacy.actions.freeze') }}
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
        v-if="said.list.length > 0"
        tone="fact"
        silent
        data-part="missing"
      >
        {{ missingWords }}
      </UiNotice>
      <UiNotice
        v-if="open && !erases && goal === undefined"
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
      <DataFileCard
        v-if="request.file"
        :id="id"
        :file="request.file"
        :ready="mayPrepare"
        :closed="!open"
        @prepare="asked = { what: 'file' }"
      />
      <PersonCard
        v-if="open && (personMode === 'search' || marked)"
        :key="personMode"
        :mode="personMode"
        :goal="goal"
        :preview="marked"
        :act="act"
        :search="search"
      />
      <FreezeCard
        v-if="freezes && (open || frozen)"
        :preview="freeze.data.value"
        :frozen="frozen"
        :code="codeOf(freeze.error.value)"
        :closed="!open"
        :reads-tickets="readsTickets"
        :act="act"
        @retry="freeze.refresh()"
      />
      <CorrectionCard
        v-if="corrects"
        :preview="correction.data.value"
        :done="request.corrected"
        :code="codeOf(correction.error.value)"
        :ready="request.identityCheck !== null"
        :closed="!open"
        @correct="(contact) => (correcting = contact)"
        @retry="correction.refresh()"
      />
      <ErasureCard
        v-if="hasPreview(request)"
        :preview="preview.data.value"
        :code="codeOf(preview.error.value)"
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
      <DisclosureCard
        v-if="hasDisclosure(request)"
        :disclosure="disclosure.data.value"
        :code="codeOf(disclosure.error.value)"
        :reads-tickets="readsTickets"
        @retry="disclosure.refresh()"
      />
      <InternalTextsCard
        v-if="disclosure.data.value && beforeFile.every(({ what }) => what !== 'person')"
        v-model="extract"
        :disclosure="disclosure.data.value"
        :act="act"
        :read="readInternal"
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
        :submit="submitAsked"
        @close="asked = undefined"
      />
      <CorrectDialog
        :contact="correcting"
        :submit="submit"
        @close="correcting = undefined"
      />
      <UnsavedChangesDialog
        :open="unsaved.asking.value"
        @stay="unsaved.stay"
        @leave="unsaved.leave"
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
