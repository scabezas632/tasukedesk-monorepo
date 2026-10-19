<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import type { TicketActivityEntry, TicketActivityPage } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { problemCode } from '../../utils/problem';
import type { ActivityView } from '../../utils/ticket-activity';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';
import ActivityFact from './ActivityFact.vue';

/**
 * The «Actividad» area of a ticket (ADR-0067 §1, §9), in place of the conversation. «Conversación» is the conversation of the slot, as it always was, and reads no history;
 * «Historial» is the facts only, one line each, newest first as the API pages them, with more on demand; «Todo» hands the facts read to the conversation of the slot, which
 * places them among the messages by date, and offers the earlier ones. The history is read again when the ticket opens, when it changed (`revision`) and each time a view that
 * shows it is chosen; an answer for an earlier read is dropped.
 */
const props = defineProps<{ ticketId: string; view: ActivityView; lookup: Lookup; contactId: string; contactName: string; revision: number }>();
defineSlots<{ default(props: { facts: readonly TicketActivityEntry[] }): unknown }>();
const { t } = useI18n();
const api = useApi();

const PAGE_SIZE = 50;
interface ActivityState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  facts: TicketActivityEntry[];
  nextCursor: string | null;
  loadingMore: boolean;
  error: unknown;
}
const state = reactive<ActivityState>({ status: 'idle', facts: [], nextCursor: null, loadingMore: false, error: undefined });
/** Each read takes the next number: only the answer of the latest one is shown. */
let request = 0;

async function read(cursor?: string): Promise<void> {
  const mine = ++request;
  if (cursor === undefined) state.status = 'loading';
  else state.loadingMore = true;
  try {
    const page = await api<TicketActivityPage>(`/api/tickets/${encodeURIComponent(props.ticketId)}/activity`, { query: { limit: PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) } });
    if (mine !== request) return;
    const known = new Set(cursor === undefined ? [] : state.facts.map((entry) => entry.id));
    state.facts = [...(cursor === undefined ? [] : state.facts), ...page.items.filter((entry) => !known.has(entry.id))];
    state.nextCursor = page.nextCursor;
    state.status = 'ready';
  } catch (error) {
    if (mine !== request) return;
    state.error = error;
    if (cursor === undefined) state.status = 'error';
    else state.nextCursor = cursor; // the facts shown stay; «Cargar más» asks again
  } finally {
    if (mine === request) state.loadingMore = false;
  }
}

const showsFacts = computed(() => props.view !== 'conversation');
watch(
  () => [props.ticketId, props.view, props.revision] as const,
  ([ticketId], before) => {
    if (before !== undefined && before[0] !== ticketId) {
      request += 1;
      state.facts = [];
      state.nextCursor = null;
      state.status = 'idle';
    }
    if (showsFacts.value) void read();
  },
  { immediate: true },
);
const loadMore = (): void => {
  if (state.nextCursor !== null && !state.loadingMore) void read(state.nextCursor);
};
</script>

<template>
  <div
    class="activity"
    :data-view="view"
  >
    <template v-if="view === 'history'">
      <UiState
        v-if="state.status === 'loading' || state.status === 'idle'"
        kind="loading"
        :title="t('tickets.activity.loading')"
      />
      <UiState
        v-else-if="state.status === 'error'"
        kind="error"
        :code="problemCode(state.error)"
      >
        <template #actions>
          <UiButton
            variant="secondary"
            data-part="retry-activity"
            @click="read()"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiState>
      <UiState
        v-else-if="state.facts.length === 0"
        kind="empty"
        :title="t('tickets.activity.empty')"
      />
      <ol
        v-else
        class="activity__history"
        data-part="history"
        :aria-label="t('tickets.activity.historyLabel')"
      >
        <li
          v-for="entry in state.facts"
          :key="entry.id"
        >
          <ActivityFact
            :entry="entry"
            :lookup="lookup"
            :contact-id="contactId"
            :contact-name="contactName"
          />
        </li>
      </ol>
      <UiButton
        v-if="state.status === 'ready' && state.nextCursor !== null"
        class="activity__more"
        variant="secondary"
        data-part="more"
        :busy="state.loadingMore"
        @click="loadMore"
      >
        {{ t('tickets.activity.more') }}
      </UiButton>
    </template>
    <template v-else>
      <UiButton
        v-if="view === 'all' && state.status === 'ready' && state.nextCursor !== null"
        class="activity__more"
        variant="link"
        data-part="older"
        :busy="state.loadingMore"
        @click="loadMore"
      >
        {{ t('tickets.activity.older') }}
      </UiButton>
      <UiState
        v-if="view === 'all' && state.status === 'error'"
        kind="error"
        :code="problemCode(state.error)"
      >
        <template #actions>
          <UiButton
            variant="secondary"
            data-part="retry-activity"
            @click="read()"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiState>
      <slot :facts="view === 'all' ? state.facts : []" />
    </template>
  </div>
</template>

<style scoped>
.activity {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.activity__history {
  display: grid;
  margin: 0;
  padding: var(--space-1);
  list-style: none;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.activity__history > li + li {
  border-block-start: 1px solid var(--color-line);
}

.activity__more {
  justify-self: start;
}

.activity :deep(.state) {
  margin: 0;
}
</style>
