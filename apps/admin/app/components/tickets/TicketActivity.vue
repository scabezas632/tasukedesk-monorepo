<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import type { TicketActivityEntry, TicketActivityPage } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { problemCode, problemMessageKey } from '../../utils/problem';
import type { ActivityView } from '../../utils/ticket-activity';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiState from '../ui/UiState.vue';
import ActivityFact from './ActivityFact.vue';

/**
 * The «Actividad» area of a ticket (ADR-0067 §1, §9), in place of the conversation. «Conversación» is the conversation of the slot, as it always was, and reads no history;
 * «Historial» is the facts only, one line each, newest first as the API pages them, with more on demand; «Todo» hands the facts read to the conversation of the slot, which
 * places them among the messages by date, and offers the earlier ones. The history is read again when the ticket opens, when it changed (`revision`) and each time a view that
 * shows it is chosen; an answer for an earlier read is dropped.
 */
const props = defineProps<{
  ticketId: string;
  productId: string;
  view: ActivityView;
  lookup: Lookup;
  contactId: string;
  contactName: string;
  revision: number;
  /** ADR-0085 §5: from the ticket detail so labels are read once per open ticket. */
  automationRuleName?: (ruleId: string) => string | undefined;
  /** ADR-0118 §3: the labels of the custom fields, from the catalog the ticket detail reads. */
  customFieldLabel?: (fieldId: string) => string | undefined;
  /** ADR-0143 §4: how the files of a FILE field are named in its facts, from the agent view. */
  fileNamesOf?: (fieldId: string) => ((attachmentId: string) => string | undefined) | undefined;
}>();
defineSlots<{ default(props: { facts: readonly TicketActivityEntry[]; ticketNumber: (id: string) => string | undefined }): unknown }>();
const { t, te } = useI18n();
const api = useApi();
const { productList } = useWorkspace();
/** A ticket leaves triage to any product of the agent (ADR-0067 §2): its name, from the products the agent works in. */
const productName = (id: string): string | undefined => productList.value.find((product) => product.id === id)?.name;

const PAGE_SIZE = 50;
interface ActivityState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  facts: TicketActivityEntry[];
  nextCursor: string | null;
  loadingMore: boolean;
  error: unknown;
  /** Why the last «Cargar más» failed; the facts already shown stay and the button asks again. */
  moreError: unknown;
  /** The numbers of the other tickets the facts read name (ADR-0095 section 5), by ticket id. */
  numbers: Record<string, string>;
}
const state = reactive<ActivityState>({ status: 'idle', facts: [], nextCursor: null, loadingMore: false, error: undefined, moreError: undefined, numbers: {} });
/** ADR-0095 section 5: the number of another ticket a fact names, from the `ticketNumbers` of every page read of this ticket. */
const ticketNumber = (id: string): string | undefined => state.numbers[id];
/** Each read takes the next number: only the answer of the latest one is shown. */
let request = 0;

async function read(cursor?: string): Promise<void> {
  const mine = ++request;
  // Asking again takes the last reason away, so a second failure appears anew and is announced.
  state.moreError = undefined;
  if (cursor === undefined) state.status = 'loading';
  else state.loadingMore = true;
  try {
    const page = await api<TicketActivityPage>(`/api/tickets/${encodeURIComponent(props.ticketId)}/activity`, { query: { limit: PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) } });
    if (mine !== request) return;
    const known = new Set(cursor === undefined ? [] : state.facts.map((entry) => entry.id));
    state.facts = [...(cursor === undefined ? [] : state.facts), ...page.items.filter((entry) => !known.has(entry.id))];
    state.nextCursor = page.nextCursor;
    state.numbers = { ...(cursor === undefined ? {} : state.numbers), ...Object.fromEntries((page.ticketNumbers ?? []).map((named) => [named.ticketId, named.number])) };
    state.moreError = undefined;
    state.status = 'ready';
  } catch (error) {
    if (mine !== request) return;
    if (cursor === undefined) {
      state.error = error;
      state.status = 'error';
    } else {
      // The facts shown stay; the failure is said beside «Cargar más», which asks again.
      state.moreError = error;
      state.nextCursor = cursor;
    }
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
      state.moreError = undefined;
      state.numbers = {};
      state.status = 'idle';
    }
    if (showsFacts.value) void read();
  },
  { immediate: true },
);
const moreFailure = computed(() => (state.moreError === undefined ? undefined : t(problemMessageKey(problemCode(state.moreError), (key) => te(key)))));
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
        compact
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
            :product-name="productName"
            :automation-rule-name="props.automationRuleName"
            :ticket-number="ticketNumber"
            :custom-field-label="props.customFieldLabel"
            :file-names-of="props.fileNamesOf"
          />
        </li>
      </ol>
      <div
        v-if="state.status === 'ready' && state.nextCursor !== null"
        class="activity__more"
      >
        <UiButton
          variant="secondary"
          data-part="more"
          :busy="state.loadingMore"
          @click="loadMore"
        >
          {{ moreFailure === undefined ? t('tickets.activity.more') : t('common.retry') }}
        </UiButton>
        <UiNotice
          v-if="moreFailure !== undefined"
          tone="error"
          data-part="more-error"
        >
          {{ moreFailure }}
        </UiNotice>
      </div>
    </template>
    <template v-else>
      <div
        v-if="view === 'all' && state.status === 'ready' && state.nextCursor !== null"
        class="activity__more"
      >
        <UiButton
          variant="link"
          data-part="older"
          :busy="state.loadingMore"
          @click="loadMore"
        >
          {{ moreFailure === undefined ? t('tickets.activity.older') : t('common.retry') }}
        </UiButton>
        <UiNotice
          v-if="moreFailure !== undefined"
          tone="error"
          data-part="more-error"
        >
          {{ moreFailure }}
        </UiNotice>
      </div>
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
      <slot
        :facts="view === 'all' ? state.facts : []"
        :ticket-number="ticketNumber"
      />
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
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  justify-self: start;
}

.activity :deep(.state) {
  margin: 0;
}
</style>
