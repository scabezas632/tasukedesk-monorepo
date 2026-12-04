<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ChosenSlackChannel, IntegrationContent, SlackApp, SlackAppConnected, SlackChannelList, SlackDirectMessagesSetting } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import IntegrationContentPanel from '../../../components/installation/IntegrationContentPanel.vue';
import SlackDirectMessagesPanel from '../../../components/installation/SlackDirectMessagesPanel.vue';
import SlackAppPanel from '../../../components/installation/SlackAppPanel.vue';
import SlackChannelPicker from '../../../components/config/SlackChannelPicker.vue';
import UiButton from '../../../components/ui/UiButton.vue';
import UiState from '../../../components/ui/UiState.vue';
import { platformScreenState } from '../../../utils/platform-screen';
import { problemCode, problemMessageKey } from '../../../utils/problem';
import { pushToast } from '../../../utils/toasts';

const { t, te } = useI18n();
const api = useApi();
useHead({ title: () => t('installation.pages.slack.title') });

// ADR-0052 §5, ADR-0054 §3: the Slack app of a self-hosted installation, for the organization's administrator only. Nothing is asked of the API for anyone else, and the API still decides.
const { me, agent, selfHosted, organizationPending } = useWorkspace();
const entitled = computed(() => agent.value?.platformAdmin === true && selfHosted.value);
const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
// The Slack app (its tokens are write-only) and the triage channel, a platform setting (docs/06). The channels are read only once the app is connected.
const slack = useAsyncData('installation-slack', () => (entitled.value ? api<SlackApp>('/api/installation/slack') : Promise.resolve(null)), { watch: [entitled] });
const slackConnected = computed(() => slack.data.value?.connected === true);
const slackChannels = useAsyncData('installation-slack-channels', () => (slackConnected.value ? api<SlackChannelList>('/api/slack/channels') : Promise.resolve(null)), { watch: [slackConnected] });
const triageChannel = useAsyncData('installation-slack-triage', () => (slackConnected.value ? api<ChosenSlackChannel>('/api/installation/slack/triage-channel') : Promise.resolve(null)), { watch: [slackConnected] });
// ADR-0070: the message content in integrations, a setting of the organization read whether or not Slack is connected yet.
const content = useAsyncData('installation-integration-content', () => (entitled.value ? api<IntegrationContent>('/api/installation/integration-content') : Promise.resolve(null)), { watch: [entitled] });
// ADR-0140 §5: whether Slack direct messages are on for the organization, read like the message content setting.
const directMessages = useAsyncData('installation-slack-direct-messages', () => (entitled.value ? api<SlackDirectMessagesSetting>('/api/installation/slack/direct-messages') : Promise.resolve(null)), { watch: [entitled] });
const triageFailure = computed(() => slackChannels.error.value ?? triageChannel.error.value);
// A failed read of the app is said in its own section, with a retry: the screen is ready once the read has an answer, either way.
const screen = computed(() =>
  platformScreenState({
    workspaceLoading: (me.status.value === 'pending' && agent.value === undefined) || organizationPending.value,
    workspaceError: failure(me.error.value),
    entitled: entitled.value,
    dataError: undefined,
    dataReady: (slack.data.value !== null && slack.data.value !== undefined) || failure(slack.error.value) !== undefined,
  }),
);
const retryTriage = (): Promise<unknown> => Promise.all([slackChannels.refresh(), triageChannel.refresh()]);
const retry = (): Promise<unknown> =>
  Promise.all([me.refresh(), entitled.value ? slack.refresh() : undefined, entitled.value ? content.refresh() : undefined, entitled.value ? directMessages.refresh() : undefined, slackConnected.value ? retryTriage() : undefined]);

const slackBusy = ref(false);
/** `errors`: where an action keeps copy of its own for a refusal (`<errors>.<code>`), read before the shared `errors.<code>`. */
async function slackAction(action: () => Promise<string>, errors?: string): Promise<void> {
  slackBusy.value = true;
  try {
    pushToast({ kind: 'success', message: await action() });
  } catch (error) {
    const code = problemCode(error);
    const own = errors === undefined ? undefined : `${errors}.${code}`;
    pushToast({ kind: 'error', message: t(own !== undefined && te(own) ? own : problemMessageKey(code, (key) => te(key))) });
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
// ADR-0077 §5: the signing secret of the connected app, write-only; a shape the API refuses is said in the words of this field, not of the tokens.
const saveSigningSecret = (signingSecret: string): Promise<void> =>
  slackAction(async () => {
    await api('/api/installation/slack/signing-secret', { method: 'PUT', body: { signingSecret } });
    return t('slack.signingSecret.toast.saved');
  }, 'slack.signingSecret.errors');
const disconnectSlack = (): Promise<void> =>
  slackAction(async () => {
    await api('/api/installation/slack', { method: 'DELETE' });
    return t('slack.app.toast.disconnected');
  });
const contentBusy = ref(false);
async function changeContent(enabled: boolean): Promise<void> {
  contentBusy.value = true;
  try {
    await api<IntegrationContent>('/api/installation/integration-content', { method: 'PUT', body: { contentInIntegrations: enabled } });
    pushToast({ kind: 'success', message: t(enabled ? 'slack.content.toast.on' : 'slack.content.toast.off') });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
  } finally {
    contentBusy.value = false;
  }
  await content.refresh();
}
const directMessagesBusy = ref(false);
async function changeDirectMessages(enabled: boolean): Promise<void> {
  directMessagesBusy.value = true;
  try {
    await api<SlackDirectMessagesSetting>('/api/installation/slack/direct-messages', { method: 'PUT', body: { enabled } });
    pushToast({ kind: 'success', message: t(enabled ? 'slack.directMessages.toast.on' : 'slack.directMessages.toast.off') });
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
  } finally {
    directMessagesBusy.value = false;
  }
  await directMessages.refresh();
}
const chooseTriageChannel = (channelId: string | null): Promise<void> =>
  slackAction(async () => {
    await api<ChosenSlackChannel>('/api/installation/slack/triage-channel', { method: 'PUT', body: { channelId } });
    return t('slack.app.toast.channelSaved');
  });
</script>

<template>
  <ConfigPage
    :title="t('installation.pages.slack.title')"
    :description="t('installation.pages.slack.description')"
    product-name=""
    audience="platform"
    section="integrations"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <SlackAppPanel
      v-if="slack.data.value"
      :app="slack.data.value"
      :busy="slackBusy"
      @connect="connectSlack"
      @disconnect="disconnectSlack"
      @save-signing-secret="saveSigningSecret"
    >
      <IntegrationContentPanel
        v-if="content.data.value"
        :key="`${content.data.value.contentInIntegrations}:${content.data.value.updatedAt}`"
        :setting="content.data.value"
        :busy="contentBusy"
        @change="changeContent"
      />
      <div
        v-else-if="content.error.value"
        class="installation__error"
        data-part="integration-content-error"
      >
        <UiState
          kind="error"
          :title="t('slack.content.unavailable')"
          :code="failure(content.error.value)"
        />
        <UiButton
          variant="secondary"
          @click="content.refresh()"
        >
          {{ t('common.retry') }}
        </UiButton>
      </div>
      <SlackDirectMessagesPanel
        v-if="directMessages.data.value"
        :key="`${directMessages.data.value.enabled}:${directMessages.data.value.updatedAt}`"
        :setting="directMessages.data.value"
        :busy="directMessagesBusy"
        @change="changeDirectMessages"
      />
      <div
        v-else-if="directMessages.error.value"
        class="installation__error"
        data-part="slack-direct-messages-error"
      >
        <UiState
          kind="error"
          :title="t('slack.directMessages.unavailable')"
          :code="failure(directMessages.error.value)"
        />
        <UiButton
          variant="secondary"
          @click="directMessages.refresh()"
        >
          {{ t('common.retry') }}
        </UiButton>
      </div>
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
        class="installation__error"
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
      class="installation__error"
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
  </ConfigPage>
</template>

<style scoped>
.installation__error {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}

.installation__triage {
  display: grid;
  gap: var(--space-2);
}
</style>
