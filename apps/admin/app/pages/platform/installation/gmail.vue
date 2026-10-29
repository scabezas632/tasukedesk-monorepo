<script setup lang="ts">
import { computed, ref } from 'vue';
import type { GmailClient, GmailClientConfigured } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import GmailClientPanel from '../../../components/installation/GmailClientPanel.vue';
import UiButton from '../../../components/ui/UiButton.vue';
import UiState from '../../../components/ui/UiState.vue';
import { platformScreenState } from '../../../utils/platform-screen';
import { problemCode, problemMessageKey } from '../../../utils/problem';
import { pushToast } from '../../../utils/toasts';

const { t, te } = useI18n();
const api = useApi();
useHead({ title: () => t('installation.pages.gmail.title') });

// ADR-0052 §5: the Gmail OAuth client of a self-hosted installation, for the organization's administrator only. Nothing is asked of the API for anyone else, and the API still decides.
const { me, agent, selfHosted, organizationPending } = useWorkspace();
const entitled = computed(() => agent.value?.platformAdmin === true && selfHosted.value);
const gmail = useAsyncData('installation-gmail-client', () => (entitled.value ? api<GmailClient>('/api/installation/gmail-client') : Promise.resolve(null)), { watch: [entitled] });
const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
// A failed read of the client is said in its own section, with a retry: the screen is ready once the read has an answer, either way.
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: (me.status.value === 'pending' && agent.value === undefined) || organizationPending.value,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: undefined,
    dataReady: (gmail.data.value !== null && gmail.data.value !== undefined) || failure(gmail.error.value) !== undefined,
  }),
);
const retry = (): Promise<unknown> => Promise.all([me.refresh(), entitled.value ? gmail.refresh() : undefined]);

// ADR-0052 §5: the client is saved through the BFF; a new client id disconnects the mailboxes, which the toast says.
const saving = ref(false);
async function saveGmailClient(value: { clientId: string; clientSecret: string }): Promise<void> {
  saving.value = true;
  try {
    const { disconnectedMailboxes } = await api<GmailClientConfigured>('/api/installation/gmail-client', { method: 'PUT', body: value });
    pushToast({ kind: 'success', message: disconnectedMailboxes > 0 ? t('installation.gmail.toast.savedDisconnected', { count: disconnectedMailboxes }) : t('installation.gmail.toast.saved') });
    await gmail.refresh();
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <ConfigPage
    :title="t('installation.pages.gmail.title')"
    :description="t('installation.pages.gmail.description')"
    product-name=""
    audience="platform"
    section="integrations"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <GmailClientPanel
      v-if="gmail.data.value"
      :client="gmail.data.value"
      :busy="saving"
      @save="saveGmailClient"
    />
    <div
      v-else-if="gmail.error.value"
      class="installation__error"
      data-part="gmail-error"
    >
      <UiState
        kind="error"
        :title="t('installation.gmail.unavailable')"
        :code="failure(gmail.error.value)"
      />
      <UiButton
        variant="secondary"
        @click="gmail.refresh()"
      >
        {{ t('common.retry') }}
      </UiButton>
    </div>
  </ConfigPage>
</template>

<style scoped>
.installation__error {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}
</style>
