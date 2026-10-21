<script setup lang="ts">
import { computed, ref } from 'vue';
import type { AttachmentRetention, AttachmentRetentionPreview, ConfigureAttachmentRetentionRequest } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import AttachmentRetentionPanel from '../../components/installation/AttachmentRetentionPanel.vue';
import { administersAnyProduct } from '../../utils/navigation';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';

const { t, te } = useI18n();
const api = useApi();
useHead({ title: () => t('retention.title') });

// ADR-0072 §5: a setting of the organization of a self-hosted installation, saved by its administrator (TENANT_ADMIN) and read by the admin of any product.
// Nothing is asked of the API for anyone else, and the API still decides every read and the save (and answers 404 in hosted mode).
const { me, agent, selfHosted, organizationPending } = useWorkspace();
const entitled = computed(() => agent.value !== undefined && selfHosted.value && (agent.value.platformAdmin || administersAnyProduct(agent.value)));
const editable = computed(() => agent.value?.platformAdmin === true);

const retention = useAsyncData('attachment-retention', () => (entitled.value ? api<AttachmentRetention>('/api/installation/attachment-retention') : Promise.resolve(null)), { watch: [entitled] });
const previewOf = (terms: Pick<ConfigureAttachmentRetentionRequest, 'days' | 'startsFrom'>): Promise<AttachmentRetentionPreview> =>
  api<AttachmentRetentionPreview>('/api/installation/attachment-retention/preview', { query: { days: terms.days, startsFrom: terms.startsFrom } });
// ADR-0072 §10: while the policy was never saved, the page says what the defaults would expire; once saved, the count is asked only when saving.
const notConfigured = computed(() => (retention.data.value?.configured === false ? retention.data.value : null));
const currentPreview = useAsyncData('attachment-retention-preview', () => (notConfigured.value === null ? Promise.resolve(null) : previewOf(notConfigured.value)), { watch: [notConfigured] });

const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: (me.status.value === 'pending' && agent.value === undefined) || organizationPending.value,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: failure(retention.error.value),
    dataReady: retention.data.value !== null && retention.data.value !== undefined,
  }),
);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), entitled.value ? retention.refresh() : undefined]);

const saving = ref(false);
async function save(value: ConfigureAttachmentRetentionRequest): Promise<void> {
  saving.value = true;
  try {
    await api<AttachmentRetention>('/api/installation/attachment-retention', { method: 'PUT', body: value });
    pushToast({ kind: 'success', message: t('retention.toast.saved') });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
    return;
  } finally {
    saving.value = false;
  }
  // The change was made: a read that fails afterwards shows as the page's error state with a retry, never as an error toast of the change.
  await retention.refresh();
}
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
    <AttachmentRetentionPanel
      v-if="retention.data.value"
      :key="`${retention.data.value.days}:${retention.data.value.startsFrom}:${retention.data.value.configuredAt}`"
      :retention="retention.data.value"
      :current-preview="currentPreview.data.value"
      :editable="editable"
      :preview-of="previewOf"
      :busy="saving"
      @save="save"
    />
  </ConfigPage>
</template>
