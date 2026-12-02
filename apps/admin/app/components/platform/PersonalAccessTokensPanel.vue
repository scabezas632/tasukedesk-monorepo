<script setup lang="ts">
import { computed, ref } from 'vue';
import type { AdminPersonalAccessToken } from '@tasuke/sdk';
import { agentsMeFirst } from '../../utils/directory';
import { formatDate } from '../../utils/format';
import { tokenState } from '../../utils/personal-access-tokens';
import type { AgentChoice } from '../../utils/personal-access-tokens';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';
import UiSwitch from '../ui/UiSwitch.vue';

type Outcome = { readonly ok: true } | { readonly ok: false; readonly code: string };

/**
 * ADR-0131 §4 (presentational): the organization's personal access tokens. The switch that turns them on for the organization (off by default; off stops every token, on again revives the ones not
 * revoked or expired), and the tokens of every agent by the agent's name with prefix, creation, expiry, last use and state, which the administrator can filter by agent and revoke, after a
 * confirmation. The list never holds a secret: the API does not return one. The page owns the calls; the API decides who may.
 */
const props = defineProps<{
  /** Whether the organization lets its agents create tokens; `undefined` while it is not read. */
  enabled: boolean | undefined;
  switchBusy: boolean;
  tokens: readonly AdminPersonalAccessToken[];
  agents: readonly AgentChoice[];
  /** The logged-in agent, who goes first in the agent filter (ADR-0134 §3). */
  meId?: string;
  filter: string;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError?: string;
  /** The rows on screen are the last ones read: a reload failed. */
  stale?: boolean;
  revoke: (token: AdminPersonalAccessToken) => Promise<Outcome>;
}>();
const emit = defineEmits<{ change: [enabled: boolean]; 'update:filter': [agentId: string]; 'load-more': []; reload: [] }>();
const { t, locale } = useI18n();

const now = Date.now();
const date = (iso: string): string => formatDate(iso, locale.value);
const names = computed(() => new Map(props.agents.map((agent) => [agent.id, agent.displayName])));
const rows = computed(() => props.tokens.map((token) => ({ token, state: tokenState(token, now), agent: names.value.get(token.agentId) ?? t('platform.personalAccessTokens.unknownAgent') })));
const filterOptions = computed(() => agentsMeFirst(props.agents, props.meId).map((agent) => ({ value: agent.id, label: agent.displayName })));

const revoking = ref<AdminPersonalAccessToken>();
const busy = ref(false);
const failure = ref<string>();

function openRevoke(token: AdminPersonalAccessToken): void {
  failure.value = undefined;
  revoking.value = token;
}

async function confirmRevoke(): Promise<void> {
  const token = revoking.value;
  if (token === undefined || busy.value) return;
  busy.value = true;
  failure.value = undefined;
  let done: Outcome;
  try {
    done = await props.revoke(token);
  } catch {
    done = { ok: false, code: 'UNKNOWN' }; // a revocation that threw (it should answer an outcome) can be tried again, never leaves the dialog busy
  } finally {
    busy.value = false;
  }
  if (done.ok) revoking.value = undefined;
  else failure.value = done.code;
}
</script>

<template>
  <div class="panel">
    <section
      class="switch cfg-card"
      aria-labelledby="personal-access-tokens-switch-title"
      data-part="tokens-switch"
    >
      <h2
        id="personal-access-tokens-switch-title"
        class="switch__title"
      >
        {{ t('platform.personalAccessTokens.switch.title') }}
      </h2>
      <UiSwitch
        :model-value="enabled === true"
        :label="t('platform.personalAccessTokens.switch.label')"
        :hint="t('platform.personalAccessTokens.switch.hint')"
        :disabled="switchBusy || enabled === undefined"
        @update:model-value="(value) => emit('change', value)"
      />
    </section>

    <div class="panel__bar">
      <UiSelect
        class="panel__filter"
        data-part="filter"
        :model-value="filter"
        :label="t('platform.personalAccessTokens.filter')"
        :placeholder="t('platform.personalAccessTokens.filterAll')"
        :options="filterOptions"
        @update:model-value="(value) => emit('update:filter', value)"
      />
    </div>

    <UiNotice
      v-if="stale"
      tone="warning"
      data-part="stale"
    >
      {{ t('platform.more.stale') }}
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="reload"
          @click="emit('reload')"
        >
          {{ t('platform.more.reload') }}
        </UiButton>
      </template>
    </UiNotice>

    <UiState
      v-if="rows.length === 0"
      kind="empty"
      :title="filter === '' ? t('platform.personalAccessTokens.empty.title') : t('platform.personalAccessTokens.emptyFiltered.title')"
      :description="filter === '' ? t('platform.personalAccessTokens.empty.text') : t('platform.personalAccessTokens.emptyFiltered.text')"
    />
    <table
      v-else
      class="cfg-table"
      role="table"
      :aria-label="t('platform.personalAccessTokens.table')"
    >
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader" class="tokens__col-token">
            {{ t('platform.personalAccessTokens.columns.token') }}
          </th>
          <th scope="col" role="columnheader">
            {{ t('platform.personalAccessTokens.columns.agent') }}
          </th>
          <th scope="col" role="columnheader">
            {{ t('platform.personalAccessTokens.columns.expires') }}
          </th>
          <th scope="col" role="columnheader">
            {{ t('platform.personalAccessTokens.columns.lastUse') }}
          </th>
          <th
            scope="col"
            role="columnheader"
            class="cfg-table__actions tokens__col-actions"
          >
            {{ t('config.actions') }}
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        <tr
          v-for="{ token, state, agent } in rows"
          :key="token.id"
          role="row"
        >
          <td role="cell" :data-label="t('platform.personalAccessTokens.columns.token')">
            <span class="token__title">
              <span
                class="cfg-strong"
                data-part="name"
              >{{ token.name }}</span>
              <span
                class="cfg-tag"
                :class="{ 'cfg-tag--archived': state !== 'active' }"
                data-part="state"
              >{{ t(`platform.personalAccessTokens.state.${state}`) }}</span>
            </span>
            <span
              class="cfg-muted token__note"
              data-part="prefix"
            >{{ t('platform.personalAccessTokens.prefix', { prefix: token.prefix }) }}</span>
            <span
              class="cfg-muted token__note"
              data-part="created"
            >{{ t('platform.personalAccessTokens.createdOn', { date: date(token.createdAt) }) }}</span>
          </td>
          <td role="cell" :data-label="t('platform.personalAccessTokens.columns.agent')">
            <span data-part="agent">{{ agent }}</span>
          </td>
          <td role="cell" :data-label="t('platform.personalAccessTokens.columns.expires')">
            <span data-part="expiry">{{ token.expiresAt === null ? t('platform.personalAccessTokens.neverExpires') : t('platform.personalAccessTokens.expiresOn', { date: date(token.expiresAt) }) }}</span>
          </td>
          <td role="cell" :data-label="t('platform.personalAccessTokens.columns.lastUse')">
            <span data-part="use">{{ token.revokedAt !== null ? t('platform.personalAccessTokens.revokedOn', { date: date(token.revokedAt) }) : token.lastUsedAt !== null ? t('platform.personalAccessTokens.usedOn', { date: date(token.lastUsedAt) }) : t('platform.personalAccessTokens.neverUsed') }}</span>
          </td>
          <td role="cell" :data-label="t('config.actions')">
            <div class="cfg-actions">
              <UiButton
                v-if="state !== 'revoked'"
                variant="quiet"
                data-part="revoke"
                :aria-label="t('platform.personalAccessTokens.revokeOf', { name: token.name })"
                @click="openRevoke(token)"
              >
                {{ t('platform.personalAccessTokens.revoke') }}
              </UiButton>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <div
      v-if="hasMore"
      class="more"
    >
      <p
        v-if="loadMoreError"
        role="alert"
        data-part="load-more-error"
      >
        {{ t('platform.more.failed') }}
      </p>
      <UiButton
        variant="secondary"
        data-part="load-more"
        :busy="loadingMore"
        @click="emit('load-more')"
      >
        {{ t(loadMoreError ? 'platform.more.retry' : 'platform.more.load') }}
      </UiButton>
    </div>

    <ConfigDialog
      :open="revoking !== undefined"
      :title="t('platform.personalAccessTokens.revokeTitle', { name: revoking?.name ?? '' })"
      :submit-label="t('platform.personalAccessTokens.revokeSubmit')"
      :busy="busy"
      :error="failure"
      @submit="confirmRevoke"
      @close="revoking = undefined"
    >
      <p>{{ t('platform.personalAccessTokens.revokeText') }}</p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.panel {
  display: grid;
  gap: var(--space-3);
}

.switch {
  display: grid;
  gap: var(--space-3);
}

.switch__title {
  margin: 0;
  font-size: var(--text-lg);
}

.panel__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: var(--space-3);
}

.panel__filter {
  flex: 0 1 18rem;
}

/* The token's name and its state: the tag never breaks, and when the name is too long for the column the whole tag goes to the next line, at its start. */
.token__title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
}

.token__title .cfg-tag {
  margin-inline-start: 0;
}

.cfg-table th.tokens__col-token {
  width: 20rem;
}

.cfg-table th.tokens__col-actions {
  width: 10rem;
}

.token__note {
  display: block;
  font-size: var(--text-sm);
}

.more {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}
</style>
