<script setup lang="ts">
import { computed, ref } from 'vue';
import type {
  AttachmentRetention,
  AttachmentRetentionPreview,
  ConfigureAttachmentRetentionRequest,
  ConfigureDataRetentionRequest,
  DataRetention,
  DataRetentionPreview,
  ExpiredCopies,
  PreviewDataRetentionRequest,
} from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import AttachmentRetentionPanel from '../../components/installation/AttachmentRetentionPanel.vue';
import DataRetentionPanel from '../../components/privacy/DataRetentionPanel.vue';
import ExpiredCopiesCard from '../../components/privacy/ExpiredCopiesCard.vue';
import UiNotice from '../../components/ui/UiNotice.vue';
import type { ExpiredCopiesAction } from '../../utils/external-copies';
import { administersAnyProduct, readsRetention } from '../../utils/navigation';
import type { ProductChoice } from '../../utils/platform-admin';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';

const { t, te } = useI18n();
const api = useApi();
useHead({ title: () => t('retention.title') });

// Nothing is asked of the API for who may not read it, and the API still decides every read and every save. The periods of the data (ADR-0191 §6) are in both ways of installing; the
// one of the files (ADR-0072 §5) only in an installation of their own, for the administrator of the organization and of any product.
const { me, agent, selfHosted, organizationPending, productList } = useWorkspace();
const entitled = computed(() => agent.value !== undefined && readsRetention(agent.value));
const readsFiles = computed(() => agent.value !== undefined && selfHosted.value && (agent.value.platformAdmin || administersAnyProduct(agent.value)));
const editable = computed(() => agent.value?.platformAdmin === true);

// Who may save needs every product there is, also the ones they have no role in: a save says all the periods, and one whose product is not known here would be taken away by it.
const catalog = useAsyncData('platform-products', () => (editable.value ? api<{ items: ProductChoice[] }>('/api/platform/products') : Promise.resolve(null)), { watch: [editable] });
const known = computed(() => (editable.value ? (catalog.data.value?.items ?? []) : productList.value));

const data = useAsyncData('data-retention', () => (entitled.value ? api<DataRetention>('/api/privacy/retention') : Promise.resolve(null)), { watch: [entitled] });
const dataPreviewOf = (terms: PreviewDataRetentionRequest): Promise<DataRetentionPreview> => api<DataRetentionPreview>('/api/privacy/retention/preview', { method: 'POST', body: terms });
// While nobody saved the periods, the page says what the proposed ones would erase today; once saved, it is counted only when saving.
const proposed = computed(() => (data.data.value?.configuredAt === null ? data.data.value : null));
const proposedPreview = useAsyncData(
  'data-retention-preview',
  () => {
    if (proposed.value === null) return Promise.resolve(null);
    const { ticketMonths, auditMonths, products: own } = proposed.value;
    return dataPreviewOf({ ticketMonths, auditMonths, products: own });
  },
  { watch: [proposed] },
);

const files = useAsyncData('attachment-retention', () => (readsFiles.value ? api<AttachmentRetention>('/api/installation/attachment-retention') : Promise.resolve(null)), { watch: [readsFiles] });
const filesPreviewOf = (terms: Pick<ConfigureAttachmentRetentionRequest, 'days' | 'startsFrom'>): Promise<AttachmentRetentionPreview> =>
  api<AttachmentRetentionPreview>('/api/installation/attachment-retention/preview', { query: { days: terms.days, startsFrom: terms.startsFrom } });
const defaultFiles = computed(() => (files.data.value?.configured === false ? files.data.value : null));
const defaultFilesPreview = useAsyncData('attachment-retention-preview', () => (defaultFiles.value === null ? Promise.resolve(null) : filesPreviewOf(defaultFiles.value)), { watch: [defaultFiles] });

// What was left outside of the tickets that expired is for who attends the requests, and for nobody else. That it cannot be read stops nothing of the page.
const attends = computed(() => agent.value?.privacyOfficer === true);
const copies = useAsyncData('expired-copies', () => (attends.value ? api<ExpiredCopies>('/api/privacy/retention/external-copies') : Promise.resolve(null)), { watch: [attends] });
async function actOnCopies(action: ExpiredCopiesAction): Promise<void> {
  const { kind, destination, reason } = action;
  const url = `/api/privacy/retention/external-copies/${destination}/${reason}`;
  try {
    await (action.kind === 'retry' ? api(`${url}/retry`, { method: 'POST' }) : api(url, { method: 'PUT', body: { ids: action.ids } }));
    pushToast({ kind: 'success', message: t(`privacy.external.expired.toast.${kind}`) });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
  }
  await copies.refresh();
}

const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: (me.status.value === 'pending' && agent.value === undefined) || organizationPending.value,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: failure(data.error.value) ?? failure(files.error.value) ?? failure(catalog.error.value),
    dataReady: Boolean(data.data.value) && (!editable.value || Boolean(catalog.data.value)) && (!readsFiles.value || Boolean(files.data.value)),
  }),
);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), editable.value ? catalog.refresh() : undefined, entitled.value ? data.refresh() : undefined, attends.value ? copies.refresh() : undefined, readsFiles.value ? files.refresh() : undefined]);

const saving = ref<'data' | 'files'>();
/** The change was made once the API answers: a read that fails afterwards is the error of the page, never an error toast of the change. */
async function save(what: 'data' | 'files', url: string, body: object, message: string, refresh: () => Promise<unknown>): Promise<void> {
  saving.value = what;
  try {
    await api(url, { method: 'PUT', body });
    pushToast({ kind: 'success', message: t(message) });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
    return;
  } finally {
    saving.value = undefined;
  }
  await refresh();
}
const saveData = (value: ConfigureDataRetentionRequest): Promise<void> => save('data', '/api/privacy/retention', value, 'dataRetention.toast.saved', () => data.refresh());
const saveFiles = (value: ConfigureAttachmentRetentionRequest): Promise<void> => save('files', '/api/installation/attachment-retention', value, 'retention.toast.saved', () => files.refresh());
</script>

<template>
  <ConfigPage
    :title="t('retention.title')"
    :description="t('retention.description')"
    product-name=""
    audience="platform"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <DataRetentionPanel
      v-if="data.data.value"
      :key="data.data.value.version"
      :retention="data.data.value"
      :products="known"
      :current-preview="proposedPreview.data.value"
      :editable="editable"
      :files="readsFiles"
      :preview-of="dataPreviewOf"
      :busy="saving === 'data'"
      @save="saveData"
    />
    <UiNotice
      v-if="copies.error.value"
      tone="warning"
      data-part="expired-copies-unread"
    >
      {{ t('privacy.external.expired.unread') }}
    </UiNotice>
    <ExpiredCopiesCard
      v-else-if="copies.data.value && copies.data.value.items.length > 0"
      :items="copies.data.value.items"
      :act="actOnCopies"
    />
    <AttachmentRetentionPanel
      v-if="files.data.value"
      :key="`${files.data.value.days}:${files.data.value.startsFrom}:${files.data.value.configuredAt}`"
      :retention="files.data.value"
      :current-preview="defaultFilesPreview.data.value"
      :editable="editable"
      :preview-of="filesPreviewOf"
      :busy="saving === 'files'"
      @save="saveFiles"
    />
  </ConfigPage>
</template>
