<script setup lang="ts">
import { computed, ref } from 'vue';
import type { GmailClient, GmailClientConfigured, InstallationStatus } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import GmailClientPanel from '../../components/installation/GmailClientPanel.vue';
import InstallationStatusPanel from '../../components/installation/InstallationStatusPanel.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiState from '../../components/ui/UiState.vue';
import { platformScreenState } from '../../utils/platform-screen';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';

const { t, te } = useI18n();
const api = useApi();
useHead({ title: () => t('installation.title') });

// ADR-0052 §5: the organization's administrator of a self-hosted installation only. Nothing is asked of the API for anyone else, and the API still decides (and answers 404 in hosted mode).
const { me, agent, selfHosted, organizationPending } = useWorkspace();
const entitled = computed(() => agent.value?.platformAdmin === true && selfHosted.value);
const status = useAsyncData('installation-status', () => (entitled.value ? api<InstallationStatus>('/api/installation/status') : Promise.resolve(null)), { watch: [entitled] });
const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: (me.status.value === 'pending' && agent.value === undefined) || organizationPending.value,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: failure(status.error.value),
    dataReady: status.data.value !== null && status.data.value !== undefined,
  }),
);
const gmail = useAsyncData('installation-gmail-client', () => (entitled.value ? api<GmailClient>('/api/installation/gmail-client') : Promise.resolve(null)), { watch: [entitled] });
const retry = (): Promise<unknown> => Promise.all([me.refresh(), entitled.value ? status.refresh() : undefined, entitled.value ? gmail.refresh() : undefined]);

// ADR-0052 §5: the client is saved through the BFF; a new client id disconnects the mailboxes, which the toast says.
const saving = ref(false);
async function saveGmailClient(value: { clientId: string; clientSecret: string }): Promise<void> {
  saving.value = true;
  try {
    const { disconnectedMailboxes } = await api<GmailClientConfigured>('/api/installation/gmail-client', { method: 'PUT', body: value });
    pushToast({ kind: 'success', message: disconnectedMailboxes > 0 ? t('installation.gmail.toast.savedDisconnected', { count: disconnectedMailboxes }) : t('installation.gmail.toast.saved') });
    await Promise.all([gmail.refresh(), status.refresh()]);
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <ConfigPage
    :title="t('installation.title')"
    :description="t('installation.description')"
    product-name=""
    audience="platform"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <div class="installation">
      <div class="installation__actions">
        <UiButton
          variant="secondary"
          data-part="refresh"
          :busy="status.status.value === 'pending'"
          @click="status.refresh()"
        >
          {{ t('installation.refresh') }}
        </UiButton>
        <NuxtLink
          class="installation__link"
          to="/platform/first-steps"
        >
          {{ t('installation.firstStepsLink') }}
        </NuxtLink>
      </div>
      <InstallationStatusPanel
        v-if="status.data.value"
        :status="status.data.value"
      />
      <GmailClientPanel
        v-if="gmail.data.value"
        :client="gmail.data.value"
        :busy="saving"
        @save="saveGmailClient"
      />
      <div
        v-else-if="gmail.error.value"
        class="installation__gmail-error"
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
    </div>
  </ConfigPage>
</template>

<style scoped>
.installation {
  display: grid;
  gap: var(--space-4);
}

.installation__gmail-error {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}

.installation__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
}

.installation__link {
  font-weight: 700;
  color: var(--color-ink);
}
</style>
