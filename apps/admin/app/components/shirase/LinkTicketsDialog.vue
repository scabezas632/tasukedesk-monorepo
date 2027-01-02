<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import type { Bulletin, Product, TicketBulkActionResult, TicketListItem, TicketSearchPage } from '@tasuke/sdk';
import { LINKED_PAGE_SIZE, LINK_LIMIT, linkCandidateFilters, productNamesOf } from '../../utils/bulletin-tickets';
import { bulletinSince, momentWords, timeToday } from '../../utils/bulletins';
import { formatDateTime } from '../../utils/format';
import { createKeyedPagedList } from '../../utils/paged-list';
import type { KeyedPagedList } from '../../utils/paged-list';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { MAX_SEARCH_TEXT, MIN_SEARCH_TEXT, normalizeNumber } from '../../utils/ticket-query';
import { pushToast } from '../../utils/toasts';
import QueueMore from '../queue/QueueMore.vue';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import { ticketSubject } from '../../utils/ticket-people';

/**
 * ADR-0173 §5: links several tickets to a bulletin from its page. It offers the open ones without a bulletin of the agent's help desks, none ticked; what is ticked stays while
 * searching. The API links one by one: the refused ones stay here, by number, with why. PERSONAL DATA: the text of a search travels in the body of a POST, never in an address.
 */
const props = defineProps<{ open: boolean; bulletin: Bulletin; teamIds: readonly string[]; products: readonly Product[]; now: number }>();
const emit = defineEmits<{ close: []; linked: [] }>();
const { t, te, locale } = useI18n();
const api = useApi();

const typed = ref('');
/** The number of each ticked ticket by its id: a search may take its row away. */
const ticked = ref(new Map<string, string>());
const refused = ref<{ id: string; number: string; code: string }[]>([]);
const failure = ref<string>();
const sending = ref(false);
const list = shallowRef<KeyedPagedList<TicketListItem>>();
/** What the list on screen was asked with: a number, a text or nothing. */
let asked: string | undefined;

function read(): void {
  const number = normalizeNumber(typed.value);
  const words = typed.value.normalize('NFC').trim();
  const text = number === undefined && [...words].length >= MIN_SEARCH_TEXT ? words : undefined;
  const next = number ?? text ?? '';
  if (next === asked) return;
  asked = next;
  const filters = linkCandidateFilters(props.bulletin, props.teamIds);
  const pages = async <T,>(page: string): Promise<T> => {
    if (text === undefined) return (await api<T>(page)) as T;
    const cursor = new URLSearchParams(page.slice(page.indexOf('?'))).get('cursor');
    const found = await api<TicketSearchPage>('/api/tickets/search', { method: 'POST', body: { q: text, ...filters, pageSize: LINKED_PAGE_SIZE, ...(cursor === null ? {} : { cursor }) } });
    return { items: found.items, nextCursor: found.nextCursor ?? null } as T;
  };
  list.value = createKeyedPagedList<TicketListItem>({ api: pages, url: '/api/tickets', limit: LINKED_PAGE_SIZE, keyOf: ({ id }) => id });
  void list.value.load(text === undefined ? { ...filters, sort: 'newest', number } : {});
}

let timer: ReturnType<typeof setTimeout> | undefined;
watch(typed, () => {
  clearTimeout(timer);
  timer = setTimeout(read, 300);
});
onBeforeUnmount(() => clearTimeout(timer));
watch(
  () => props.open,
  (open) => {
    clearTimeout(timer);
    typed.value = '';
    ticked.value = new Map();
    refused.value = [];
    failure.value = undefined;
    asked = undefined;
    list.value = undefined;
    if (open) read();
  },
  { immediate: true },
);

const items = computed(() => list.value?.state.items ?? []);
const paging = computed(() => ({ hasMore: list.value?.state.nextCursor !== null, loadingMore: list.value?.state.loadingMore ?? false, refreshing: false, loadMoreError: list.value?.state.loadMoreError }));
const productOf = computed(() => productNamesOf(items.value, props.products));
const intro = computed(() => {
  const since = bulletinSince(props.bulletin) ?? '';
  const time = timeToday(since, props.now, locale.value);
  return time === undefined
    ? t('shirase.bulletins.linked.dialog.sinceDate', { date: formatDateTime(since, locale.value) })
    : t('shirase.bulletins.linked.dialog.sinceTime', { time });
});
const count = computed(() => ticked.value.size);
const tooMany = computed(() => count.value > LINK_LIMIT);
const submitLabel = computed(() => (count.value === 0 ? t('shirase.bulletins.linked.dialog.submit') : t('shirase.bulletins.linked.dialog.submitCount', { count: count.value }, count.value)));
const said = (code: string): string => t(problemMessageKey(code, (key) => te(key)));

function tick({ id, number }: TicketListItem, on: boolean): void {
  const next = new Map(ticked.value);
  if (on) next.set(id, number);
  else next.delete(id);
  ticked.value = next;
}

async function submit(): Promise<void> {
  if (count.value === 0 || tooMany.value || sending.value) return;
  const chosen = ticked.value;
  sending.value = true;
  failure.value = undefined;
  refused.value = [];
  try {
    const { results } = await api<{ results: TicketBulkActionResult[] }>('/api/ticket-bulk-actions', {
      method: 'POST',
      body: { ticketIds: [...chosen.keys()], action: { type: 'LINK_BULLETIN', bulletinId: props.bulletin.id } },
    });
    const refusals = results.filter((result) => result.outcome === 'REFUSED');
    const linked = results.length - refusals.length;
    if (linked > 0) {
      pushToast({ kind: 'success', message: t('shirase.bulletins.linked.count', { count: linked }, linked) });
      emit('linked');
    }
    if (refusals.length === 0) return emit('close');
    refused.value = refusals.map(({ ticketId, code }) => ({ id: ticketId, number: chosen.get(ticketId) ?? '—', code: code ?? 'UNKNOWN' }));
    ticked.value = new Map();
    void list.value?.reload();
  } catch (error) {
    failure.value = problemCode(error);
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <UiDialog
    :open="open"
    :title="t(`shirase.bulletins.linked.dialog.title.${bulletin.kind}`)"
    sheet
    @close="emit('close')"
  >
    <div
      v-if="open"
      class="link"
    >
      <p class="cfg-muted">
        {{ intro }}
      </p>
      <UiInput
        v-model="typed"
        data-part="candidate-search"
        :label="t('shirase.bulletins.linked.dialog.search')"
        :maxlength="MAX_SEARCH_TEXT"
        :control-attrs="{ placeholder: t('shirase.bulletins.linked.dialog.searchHint') }"
      />
      <UiNotice
        v-if="refused.length > 0"
        tone="error"
        data-part="link-refused"
      >
        {{ t('shirase.bulletins.linked.dialog.refused') }}
        <ul class="link__refused">
          <li
            v-for="ticket in refused"
            :key="ticket.id"
          >
            <strong>{{ ticket.number }}</strong> {{ said(ticket.code) }}
          </li>
        </ul>
      </UiNotice>
      <UiNotice
        v-if="failure !== undefined"
        tone="error"
        data-part="link-error"
      >
        {{ said(failure) }}
      </UiNotice>
      <p
        v-if="list?.state.status === 'loading'"
        class="cfg-muted"
        role="status"
      >
        {{ t('common.loading') }}
      </p>
      <UiNotice
        v-else-if="list?.state.status === 'error'"
        tone="error"
        compact
      >
        {{ said(problemCode(list.state.error)) }}
        <template #actions>
          <UiButton
            variant="secondary"
            @click="list.load()"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiNotice>
      <p
        v-else-if="items.length === 0"
        class="cfg-muted"
      >
        {{ t('shirase.bulletins.linked.dialog.empty') }}
      </p>
      <ul
        v-else
        class="link__rows"
        :aria-label="t('shirase.bulletins.linked.dialog.list')"
      >
        <li
          v-for="ticket in items"
          :key="ticket.id"
          data-part="candidate"
        >
          <label class="link__row">
            <input
              type="checkbox"
              :value="ticket.id"
              :checked="ticked.has(ticket.id)"
              @change="tick(ticket, ($event.target as HTMLInputElement).checked)"
            >
            <span class="link__number">{{ ticket.number }}</span>
            <span class="link__subject">{{ ticketSubject(ticket, t) }}<span
              v-if="productOf(ticket.productId)"
              class="link__product"
            > {{ productOf(ticket.productId) }}</span></span>
            <span class="link__time">{{ momentWords(ticket.createdAt, now, locale) }}</span>
          </label>
        </li>
      </ul>
      <QueueMore
        v-if="list?.state.status === 'ready'"
        :list="paging"
        @load-more="list.loadMore()"
      />
    </div>
    <template #footer>
      <p
        v-if="tooMany"
        class="link__limit"
        role="status"
      >
        {{ t('shirase.bulletins.linked.dialog.tooMany') }}
      </p>
      <UiButton
        variant="quiet"
        @click="emit('close')"
      >
        {{ t('common.cancel') }}
      </UiButton>
      <UiButton
        data-part="link-submit"
        :busy="sending"
        :disabled="count === 0 || tooMany"
        @click="submit"
      >
        {{ submitLabel }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.link {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.link p {
  margin: 0;
}

.link__refused {
  margin: var(--space-1) 0 0;
  padding: 0;
  list-style: none;
}

.link__rows {
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.link__rows li + li {
  border-block-start: 1px solid var(--color-line);
}

.link__row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  cursor: pointer;
}

.link__row input {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
}

.link__number {
  flex: none;
  font-size: var(--text-sm);
  font-weight: 700;
}

.link__subject {
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}

.link__product,
.link__time,
.link__limit {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.link__time {
  flex: none;
}

.link__limit {
  flex: 1 1 100%;
  margin: 0;
}
</style>
