<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ChosenSlackChannel, SlackChannelList } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import SlackChannelPicker from '../../components/config/SlackChannelPicker.vue';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';

/**
 * docs/06, ADR-0054 §8: the Slack channels of the product in use, for its PRODUCT_ADMIN: the product's (a thread per ticket) and each team's (a thread per escalation),
 * chosen from the channels the bot was invited to. Slack is optional (ADR-0037): without it the page says so and nothing else changes in the panel.
 */
const { t, te } = useI18n();
const api = useApi();
const { productId, productName, directory, state: baseState, code: baseCode, retry } = useConfigScreen();
useHead({ title: () => t('slack.channels.productTitle') });

const channels = useAsyncData(
  () => `slack-channels-${productId.value ?? 'none'}`,
  () => (productId.value === undefined ? Promise.resolve(null) : api<SlackChannelList>('/api/slack/channels')),
  { watch: [productId] },
);
const productChannel = useAsyncData(
  () => `slack-product-channel-${productId.value ?? 'none'}`,
  () => (productId.value === undefined ? Promise.resolve(null) : api<ChosenSlackChannel>(`/api/products/${productId.value}/slack-channel`)),
  { watch: [productId] },
);
const teams = computed(() => directory.value.teams);
const teamChannels = useAsyncData(
  () => `slack-team-channels-${productId.value ?? 'none'}-${teams.value.map((team) => team.id).join(',')}`,
  async () => Object.fromEntries(await Promise.all(teams.value.map(async (team) => [team.id, (await api<ChosenSlackChannel>(`/api/teams/${team.id}/slack-channel`)).channel] as const))),
  { watch: [teams] },
);

const failure = computed(() => channels.error.value ?? productChannel.error.value ?? teamChannels.error.value);
const state = computed(() =>
  baseState.value !== 'ready' ? baseState.value : failure.value ? 'error' : channels.data.value && productChannel.data.value && teamChannels.data.value ? 'ready' : 'loading',
);
const code = computed(() => baseCode.value ?? (failure.value ? problemCode(failure.value) : undefined));

const busy = ref<string>();
async function choose(key: string, url: string, channelId: string | null, refresh: () => Promise<unknown>): Promise<void> {
  busy.value = key;
  try {
    await api<ChosenSlackChannel>(url, { method: 'PUT', body: { channelId } });
    pushToast({ kind: 'success', message: t('slack.app.toast.channelSaved') });
    await refresh();
  } catch (error) {
    pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
  } finally {
    busy.value = undefined;
  }
}
const reload = (): Promise<unknown> => Promise.all([retry(), channels.refresh(), productChannel.refresh(), teamChannels.refresh()]);
</script>

<template>
  <ConfigPage
    section="channels"
    :title="t('slack.channels.productTitle')"
    :description="t('slack.channels.productDescription')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="reload"
  >
    <div
      v-if="productId && channels.data.value"
      class="slack-page"
    >
      <section
        class="slack-page__section"
        aria-labelledby="slack-product"
        data-part="product-channel"
      >
        <h2 id="slack-product">
          {{ t('slack.channels.productChannel') }}
        </h2>
        <p>{{ t('slack.channels.productChannelText') }}</p>
        <SlackChannelPicker
          :label="t('slack.channels.productChannel')"
          :current="productChannel.data.value?.channel ?? null"
          :channels="channels.data.value.channels"
          :connected="channels.data.value.connected"
          :busy="busy === 'product'"
          @choose="(channelId) => choose('product', `/api/products/${productId}/slack-channel`, channelId, productChannel.refresh)"
        />
      </section>
      <section
        class="slack-page__section"
        aria-labelledby="slack-teams"
        data-part="team-channels"
      >
        <h2 id="slack-teams">
          {{ t('slack.channels.teamsTitle') }}
        </h2>
        <p>{{ t('slack.channels.teamsText') }}</p>
        <div
          v-for="team in teams"
          :key="team.id"
          class="slack-page__team"
          :data-team="team.id"
        >
          <h3>{{ team.name }}</h3>
          <SlackChannelPicker
            :label="t('slack.channels.teamChannel', { team: team.name })"
            :current="teamChannels.data.value?.[team.id] ?? null"
            :channels="channels.data.value.channels"
            :connected="channels.data.value.connected"
            :busy="busy === team.id"
            @choose="(channelId) => choose(team.id, `/api/teams/${team.id}/slack-channel`, channelId, teamChannels.refresh)"
          />
        </div>
      </section>
    </div>
  </ConfigPage>
</template>

<style scoped>
.slack-page {
  display: grid;
  gap: var(--space-4);
}

.slack-page__section,
.slack-page__team {
  display: grid;
  gap: var(--space-2);
}

.slack-page__section {
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.slack-page__section h2 {
  font-size: var(--text-lg);
}

.slack-page__team h3 {
  font-size: var(--text-md);
}
</style>
