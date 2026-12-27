<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { MonitoringConnection, MonitoringKeyRotated, MonitoringSignal } from '@tasuke/sdk';
import { useMonitoringAction } from '../../../composables/useMonitoring';
import type { ConnectionActions } from '../../../composables/useMonitoring';
import { labelToSend, momentOfDay, namesItsLabel, prefixOf, shownKey, signalsAddress } from '../../../utils/monitoring';
import { formatDate } from '../../../utils/format';
import { createPagedList } from '../../../utils/paged-list';
import { problemCode, problemMessageKey } from '../../../utils/problem';
import ConfigDialog from '../../config/ConfigDialog.vue';
import SecretDialog from '../../platform/SecretDialog.vue';
import QueueMore from '../../queue/QueueMore.vue';
import UiButton from '../../ui/UiButton.vue';
import UiDialog from '../../ui/UiDialog.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiInput from '../../ui/UiInput.vue';
import UiNotice from '../../ui/UiNotice.vue';
import UiState from '../../ui/UiState.vue';
import UiTabs from '../../ui/UiTabs.vue';
import SignalTable from './SignalTable.vue';
import ToolSteps from './ToolSteps.vue';

/** ADR-0173 §6: the signals of a connection and what is known of it. Only the administrator of the organization changes it, and a revoked one nobody does. `stale`: it could not be read again. */
const props = defineProps<{ connection: MonitoringConnection; administers: boolean; now: number; stale?: boolean; actions: ConnectionActions }>();
const { t, te, locale } = useI18n();
const api = useApi();

const revoked = computed(() => props.connection.revokedAt !== null);
const changes = computed(() => props.administers && !revoked.value);
const moment = (iso: string): string => momentOfDay(iso, props.now, locale.value, t);
const tool = computed(() => (props.connection.tool === 'OTHER' ? t('shirase.monitoring.yourTool') : t(`shirase.monitoring.tools.${props.connection.tool}`)));
const previous = computed(() => {
  const until = props.connection.previousKeyValidUntil;
  return until !== null && Date.parse(until) > props.now ? until : undefined;
});
/** The general words of a change made meanwhile say to reload, which is already done here. */
const said = (code: string): string => t(code === 'CONCURRENT_MODIFICATION' ? 'shirase.monitoring.key.changedMeanwhile' : problemMessageKey(code, (key) => te(key)));

const PAGE = 30;
const list = createPagedList<MonitoringSignal>({ api, url: `/api/monitoring/connections/${encodeURIComponent(props.connection.id)}/signals`, limit: PAGE });
const filter = ref('all');
watch(filter, (value) => void list.load(value === 'ignored' ? { ignored: 'true' } : {}), { immediate: true });
/** What a signal does is known a moment after it arrives. */
const unfinished = (): boolean => list.state.items.some(({ ignored, outcome }) => ignored === null && outcome === null);
// With each reading of the connection, a new signal shows by itself, what the last ones did too, and those that could not be read are asked again; except to who went on to the older ones: reading the first page again would take them away.
watch(() => props.connection, (read, before) => {
  if ((read.lastSignalAt !== before.lastSignalAt || list.state.stale || unfinished()) && list.state.items.length <= PAGE) void list.reload();
});
const paging = computed(() => ({ hasMore: list.state.nextCursor !== null, loadingMore: list.state.loadingMore, refreshing: false, loadMoreError: list.state.loadMoreError }));
const tabs = computed(() => [
  { id: 'all', label: t('shirase.monitoring.signals.all') },
  { id: 'ignored', label: t('shirase.monitoring.signals.ignored', { count: props.connection.ignored }) },
]);

const pasting = ref(false);

// Name and label.
const editing = ref<{ name: string; label: string }>();
const nameError = ref(false);
const change = useMonitoringAction();
function openChange(): void {
  change.reset();
  nameError.value = false;
  editing.value = { name: props.connection.name, label: props.connection.serviceLabel ?? '' };
}
async function save(): Promise<void> {
  const { name, label } = editing.value!;
  nameError.value = name.trim() === '';
  if (nameError.value) return;
  if (await change.run(() => props.actions.change({ name: name.trim(), ...labelToSend(props.connection.tool, label) }))) editing.value = undefined;
}

// Revoking, and what ends a key that still works, ask first.
type Question = 'revoke' | 'again' | 'cut';
const asking = ref<Question>();
const question = useMonitoringAction();
const rotated = ref<MonitoringKeyRotated>();
const ended = ref(false);
const rotation = useMonitoringAction();
const cut = useMonitoringAction();
/** The key that was on screen when the person asked: the API refuses once it is another one. */
let seen = '';
const rotate = async (): Promise<void> => {
  const answer = await props.actions.rotate(seen);
  ended.value = false;
  cut.reset();
  rotated.value = answer;
};
function ask(what: Question): void {
  seen = props.connection.keyPrefix;
  question.reset();
  rotation.reset();
  asking.value = what;
}
function changeKey(): void {
  if (previous.value !== undefined) return ask('again');
  seen = props.connection.keyPrefix;
  void rotation.run(rotate);
}
const ANSWERS: Readonly<Record<Question, () => Promise<void>>> = { revoke: () => props.actions.revoke(), again: rotate, cut: () => props.actions.endPrevious(seen) };
async function answer(): Promise<void> {
  const what = asking.value!;
  const done = await question.run(ANSWERS[what]);
  // Asking again would send the same key: the card says what happened, and the next try reads the key there is now.
  const stale = what !== 'revoke' && question.code.value === 'CONCURRENT_MODIFICATION';
  if (stale) rotation.code.value = question.code.value;
  if (done || stale) asking.value = undefined;
}
const cutNew = async (): Promise<void> => {
  const shown = rotated.value!;
  const done = await cut.run(() => props.actions.endPrevious(prefixOf(shown.key)));
  if (rotated.value === shown) ended.value = done;
  else cut.reset(); // the dialog that asked is gone: its answer says nothing of the key in this one
};
const DIALOGS: Readonly<Record<Question, { title: string; text: string; submit: string }>> = {
  revoke: { title: 'revoke.title', text: 'revoke.text', submit: 'revoke.action' },
  again: { title: 'key.againTitle', text: 'key.againText', submit: 'key.change' },
  cut: { title: 'key.cutTitle', text: 'key.cutText', submit: 'key.cut' },
};
const dialog = computed(() => DIALOGS[asking.value ?? 'revoke']);
</script>

<template>
  <div class="connection">
    <UiNotice
      v-if="stale || list.state.stale"
      class="connection__notice"
      tone="warning"
      data-part="stale"
    >
      {{ t('inbox.stale') }}
    </UiNotice>
    <UiNotice
      v-if="connection.revokedAt"
      class="connection__notice"
      tone="info"
      silent
      data-part="revoked-since"
    >
      {{ t('shirase.monitoring.page.revoked', { when: moment(connection.revokedAt) }) }}
    </UiNotice>
    <section
      class="cfg-card connection__signals"
      data-part="signals"
    >
      <header class="connection__head">
        <h2>{{ t('shirase.monitoring.signals.title') }}</h2>
        <UiTabs
          v-model="filter"
          :tabs="tabs"
          :label="t('shirase.monitoring.signals.filter')"
        />
      </header>
      <div role="tabpanel">
        <UiState
          v-if="list.state.status === 'error'"
          kind="error"
          :code="problemCode(list.state.error)"
        >
          <template #actions>
            <UiButton
              variant="secondary"
              @click="list.load()"
            >
              {{ t('common.retry') }}
            </UiButton>
          </template>
        </UiState>
        <UiState
          v-else-if="list.state.status !== 'ready'"
          kind="loading"
          :title="t('config.loading')"
        />
        <p
          v-else-if="list.state.items.length === 0"
          class="cfg-muted connection__empty"
        >
          {{ t(filter === 'ignored' ? 'shirase.monitoring.signals.emptyIgnored' : 'shirase.monitoring.signals.empty') }}
        </p>
        <SignalTable
          v-else
          :signals="list.state.items"
          :now="now"
        />
      </div>
      <QueueMore
        :list="paging"
        @load-more="list.loadMore()"
      />
    </section>

    <aside class="connection__side">
      <section
        class="cfg-card connection__card"
        data-part="details"
      >
        <h2>{{ t('shirase.monitoring.data.title') }}</h2>
        <dl class="connection__facts">
          <div>
            <dt>{{ t('shirase.monitoring.data.tool') }}</dt>
            <dd>{{ t(`shirase.monitoring.tools.${connection.tool}`) }}</dd>
          </div>
          <div v-if="connection.serviceLabel">
            <dt>{{ t('shirase.monitoring.data.label') }}</dt>
            <dd>{{ connection.serviceLabel }}</dd>
          </div>
          <div>
            <dt>{{ t('shirase.monitoring.data.created') }}</dt>
            <dd>{{ formatDate(connection.createdAt, locale) }}</dd>
          </div>
          <div>
            <dt>{{ t('shirase.monitoring.data.by') }}</dt>
            <dd>{{ connection.createdBy.displayName ?? t('shirase.bulletins.someone') }}</dd>
          </div>
        </dl>
        <div
          v-if="!revoked"
          class="connection__actions"
        >
          <UiButton
            variant="quiet"
            data-part="paste"
            @click="pasting = true"
          >
            {{ connection.tool === 'OTHER' ? t('shirase.monitoring.data.pasteOther') : t('shirase.monitoring.data.paste', { tool }) }}
          </UiButton>
          <UiButton
            v-if="changes"
            variant="quiet"
            data-part="change"
            @click="openChange"
          >
            {{ t(namesItsLabel(connection.tool) ? 'shirase.monitoring.data.changeWithLabel' : 'shirase.monitoring.data.change') }}
          </UiButton>
        </div>
      </section>

      <section
        v-if="!revoked"
        class="cfg-card connection__card"
        data-part="key"
      >
        <h2>{{ t('shirase.monitoring.key.title') }}</h2>
        <code class="connection__prefix">{{ shownKey(connection.keyPrefix) }}</code>
        <p class="cfg-muted">
          {{ t('shirase.monitoring.key.use') }}
        </p>
        <div
          v-if="previous"
          class="connection__previous"
          data-part="previous"
        >
          <p class="cfg-strong">
            {{ t('shirase.monitoring.key.previous', { when: moment(previous) }) }}
          </p>
          <UiButton
            v-if="changes"
            variant="quiet"
            data-part="cut"
            @click="ask('cut')"
          >
            {{ t('shirase.monitoring.key.cut') }}
          </UiButton>
        </div>
        <UiNotice
          v-if="rotation.code.value"
          tone="error"
        >
          {{ said(rotation.code.value) }}
        </UiNotice>
        <div v-if="changes">
          <UiButton
            variant="secondary"
            data-part="rotate"
            :busy="rotation.busy.value"
            @click="changeKey"
          >
            {{ t('shirase.monitoring.key.change') }}
          </UiButton>
        </div>
      </section>

      <div v-if="changes">
        <UiButton
          variant="quiet"
          data-part="revoke"
          @click="ask('revoke')"
        >
          <UiIcon name="trash" />
          {{ t('shirase.monitoring.revoke.action') }}
        </UiButton>
      </div>
    </aside>

    <UiDialog
      :open="pasting"
      sheet
      :title="connection.tool === 'OTHER' ? t('shirase.monitoring.data.pasteOther') : t('shirase.monitoring.data.paste', { tool })"
      @close="pasting = false"
    >
      <ToolSteps
        v-if="pasting"
        class="connection__paste"
        :tool="connection.tool"
        :url="signalsAddress(connection.signalsUrl)"
      />
    </UiDialog>

    <ConfigDialog
      :open="editing !== undefined"
      :title="t('shirase.monitoring.data.changeTitle')"
      :submit-label="t('shirase.monitoring.data.save')"
      :busy="change.busy.value"
      :error="change.code.value"
      @submit="save"
      @close="editing = undefined"
    >
      <template v-if="editing">
        <UiInput
          v-model="editing.name"
          :label="t('shirase.monitoring.connectPage.name')"
          :error="nameError ? t('config.name.empty') : undefined"
          :maxlength="100"
          required
        />
        <UiInput
          v-if="namesItsLabel(connection.tool)"
          v-model="editing.label"
          :label="t('shirase.monitoring.connectPage.label')"
          :hint="t('shirase.monitoring.connectPage.labelHint')"
          :maxlength="100"
        />
      </template>
    </ConfigDialog>

    <ConfigDialog
      :open="asking !== undefined"
      :title="t(`shirase.monitoring.${dialog.title}`)"
      :submit-label="t(`shirase.monitoring.${dialog.submit}`)"
      :busy="question.busy.value"
      :error="question.code.value"
      @submit="answer"
      @close="asking = undefined"
    >
      <p>{{ t(`shirase.monitoring.${dialog.text}`, { tool }) }}</p>
    </ConfigDialog>

    <SecretDialog
      :open="rotated !== undefined"
      :label="connection.name"
      :secret="rotated?.key"
      words="shirase.monitoring.secret"
      @done="rotated = undefined"
    >
      <div
        v-if="rotated"
        class="connection__previous connection__previous--new"
      >
        <p
          v-if="ended"
          class="cfg-strong"
          role="status"
        >
          {{ t('shirase.monitoring.key.cutDone') }}
        </p>
        <template v-else>
          <p class="cfg-strong">
            {{ t('shirase.monitoring.key.previous', { when: moment(rotated.previousKeyValidUntil) }) }}
          </p>
          <p class="cfg-muted">
            {{ t('shirase.monitoring.secret.how', { tool }) }}
          </p>
          <UiNotice
            v-if="cut.code.value"
            tone="error"
          >
            {{ said(cut.code.value) }}
          </UiNotice>
          <UiButton
            variant="secondary"
            data-part="cut-new"
            :busy="cut.busy.value"
            @click="cutNew"
          >
            {{ t('shirase.monitoring.key.cut') }}
          </UiButton>
        </template>
      </div>
    </SecretDialog>
  </div>
</template>

<style scoped>
.connection {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 18rem;
  gap: var(--space-4);
  align-items: start;
}

.connection__notice {
  grid-column: 1 / -1;
}

.connection__signals {
  min-width: 0;
  padding: 0;
}

.connection__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
  padding: var(--space-3) var(--space-4) 0;
}

.connection__empty {
  padding: var(--space-4);
}

.connection__side,
.connection__card,
.connection__previous {
  display: grid;
  gap: var(--space-3);
  align-content: start;
  justify-items: start;
  min-width: 0;
}

.connection__side {
  justify-items: stretch;
}

.connection__facts {
  justify-self: stretch;
  margin: 0;
}

.connection__facts > div {
  display: flex;
  justify-content: space-between;
  gap: var(--space-3);
  padding-block: var(--space-2);
  border-bottom: 1px solid var(--color-line);
}

.connection__facts > div:last-child {
  border-bottom: 0;
}

.connection__facts dt {
  color: var(--color-ink-muted);
}

.connection__facts dd {
  min-width: 0;
  margin: 0;
  font-weight: 700;
  text-align: end;
  overflow-wrap: anywhere;
}

.connection__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.connection__prefix {
  font-family: var(--font-mono);
  overflow-wrap: anywhere;
}

.connection__previous {
  gap: var(--space-2);
}

/* The body of a sheet has no space of its own above and below. */
.connection__paste {
  padding-block: var(--space-4);
}

.connection__previous--new {
  padding: var(--space-3);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-md);
}

@media (max-width: 71.99rem) {
  .connection {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
