<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ChosenSlackChannel, GmailClient, GmailClientConfigured, InstallationStatus, SlackApp, SlackAppConnected, SlackChannelList } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import GmailClientPanel from '../../components/installation/GmailClientPanel.vue';
import InstallationStatusPanel from '../../components/installation/InstallationStatusPanel.vue';
import SlackAppPanel from '../../components/installation/SlackAppPanel.vue';
import SlackChannelPicker from '../../components/config/SlackChannelPicker.vue';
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
// ADR-0054 §3: the Slack app (its tokens are write-only) and the triage channel, a platform setting (docs/06). Read only once the app is connected.
const slack = useAsyncData('installation-slack', () => (entitled.value ? api<SlackApp>('/api/installation/slack') : Promise.resolve(null)), { watch: [entitled] });
const slackConnected = computed(() => slack.data.value?.connected === true);
const slackChannels = useAsyncData('installation-slack-channels', () => (slackConnected.value ? api<SlackChannelList>('/api/slack/channels') : Promise.resolve(null)), { watch: [slackConnected] });
const triageChannel = useAsyncData('installation-slack-triage', () => (slackConnected.value ? api<ChosenSlackChannel>('/api/installation/slack/triage-channel') : Promise.resolve(null)), { watch: [slackConnected] });
const triageFailure = computed(() => slackChannels.error.value ?? triageChannel.error.value);
const retryTriage = (): Promise<unknown> => Promise.all([slackChannels.refresh(), triageChannel.refresh()]);
const retry = (): Promise<unknown> =>
  Promise.all([
    me.refresh(),
    entitled.value ? status.refresh() : undefined,
    entitled.value ? gmail.refresh() : undefined,
    entitled.value ? slack.refresh() : undefined,
    slackConnected.value ? retryTriage() : undefined,
  ]);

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

const slackBusy = ref(false);
async function slackAction(action: () => Promise<string>): Promise<void> {
  slackBusy.value = true;
  try {
    pushToast({ kind: 'success', message: await action() });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
    return;
  } finally {
    slackBusy.value = false;
  }
  // The change was made: a read that fails afterwards shows on its own section (`refresh` never rejects; it sets `error`), with a retry, never as an error toast of the change.
  await Promise.all([slack.refresh(), slackChannels.refresh(), triageChannel.refresh()]);
}
const connectSlack = (value: { botToken: string; appToken: string }): Promise<void> =>
  slackAction(async () => {
    const { workspace } = await api<SlackAppConnected>('/api/installation/slack', { method: 'PUT', body: value });
    return t('slack.app.toast.connected', { workspace: workspace.teamName || workspace.teamId });
  });
const disconnectSlack = (): Promise<void> =>
  slackAction(async () => {
    await api('/api/installation/slack', { method: 'DELETE' });
    return t('slack.app.toast.disconnected');
  });
const chooseTriageChannel = (channelId: string | null): Promise<void> =>
  slackAction(async () => {
    await api<ChosenSlackChannel>('/api/installation/slack/triage-channel', { method: 'PUT', body: { channelId } });
    return t('slack.app.toast.channelSaved');
  });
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
      <SlackAppPanel
        v-if="slack.data.value"
        :app="slack.data.value"
        :busy="slackBusy"
        @connect="connectSlack"
        @disconnect="disconnectSlack"
      >
        <section
          v-if="slackConnected && slackChannels.data.value && triageChannel.data.value"
          class="installation__triage"
          aria-labelledby="slack-triage"
          data-part="slack-triage"
        >
          <h3 id="slack-triage">
            {{ t('slack.channels.triageTitle') }}
          </h3>
          <p>{{ t('slack.channels.triageText') }}</p>
          <SlackChannelPicker
            :label="t('slack.channels.triageTitle')"
            :current="triageChannel.data.value.channel"
            :channels="slackChannels.data.value.channels"
            :connected="slackChannels.data.value.connected"
            :busy="slackBusy"
            @choose="chooseTriageChannel"
          />
        </section>
        <div
          v-else-if="slackConnected && triageFailure"
          class="installation__gmail-error"
          data-part="slack-triage-error"
        >
          <UiState
            kind="error"
            :title="t('slack.channels.unavailable')"
            :code="failure(triageFailure)"
          />
          <UiButton
            variant="secondary"
            @click="retryTriage()"
          >
            {{ t('common.retry') }}
          </UiButton>
        </div>
      </SlackAppPanel>
      <div
        v-else-if="slack.error.value"
        class="installation__gmail-error"
        data-part="slack-error"
      >
        <UiState
          kind="error"
          :title="t('slack.app.unavailable')"
          :code="failure(slack.error.value)"
        />
        <UiButton
          variant="secondary"
          @click="slack.refresh()"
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

.installation__triage {
  display: grid;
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
