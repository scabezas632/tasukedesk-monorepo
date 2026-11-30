<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { AgentTicketView, InternalRequestTarget, InternalRequestTargetList, OpenInternalRequestRequest, TicketDependency, TicketDependencyList, TicketOpened } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { canOpenInternalRequest, dependencyStateKey, isOpenDependency } from '../../utils/internal-requests';
import { waitsOnThisSide } from '../../utils/conversation-tabs';
import { moveNoteChoices } from '../../utils/ticket-move';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiState from '../ui/UiState.vue';
import StatusSeal from '../tickets/StatusSeal.vue';
import OpenInternalRequestDialog from './OpenInternalRequestDialog.vue';

/**
 * «Solicitudes a otros productos · n» (ADR-0110 §4, §5), in the side of the ticket: an index of its requests, read from the API, which says what the agent may see of each one and
 * whether they are its interlocutor. Each one selects its tab of the activity (`select`), where its conversation is; `selected` is the tab on view. In the side pane it is a line of
 * chips («número · estado», on the warning ground when the request waits on this side); in the wide view (`wide`) an index of 44 px rows with the product, the number and the state
 * as a seal. Who cannot read the dependent ticket sees its number and product alone. A ticket without dependencies shows nothing; «Abrir solicitud a otro producto» is also an action of the ticket that opens this panel's dialog (`openRequest`), so it opens
 * on a ticket whose panel is hidden. It reads the dependencies again after every change and tells the ticket (whose history gained a fact). `dependencies` hands every one it read to
 * the ticket, whose activity has a tab per request (their composers call `send`); `open-dependencies` says which ones are open, for the warning before resolving (§3).
 */
const props = withDefaults(defineProps<{ ticket: AgentTicketView; lookup: Lookup; wide?: boolean; selected?: string }>(), { wide: false, selected: undefined });
const emit = defineEmits<{ changed: []; select: [ticketId: string]; dependencies: [dependencies: TicketDependency[]]; 'open-dependencies': [dependencies: TicketDependency[]] }>();
const { t, te } = useI18n();
const api = useApi();
const headingId = useId();

const items = ref<TicketDependency[]>([]);
const status = ref<'loading' | 'ready' | 'error'>('loading');
const error = ref<unknown>();
const stale = ref(false);
let generation = 0;

const url = (ticketId: string, path: string): string => `/api/tickets/${encodeURIComponent(ticketId)}/${path}`;

async function load(ticketId: string, quietly = false): Promise<void> {
  const mine = ++generation;
  if (!quietly) status.value = 'loading';
  try {
    const answer = await api<TicketDependencyList | undefined>(url(ticketId, 'dependencies'));
    if (mine !== generation) return;
    items.value = answer?.items ?? [];
    status.value = 'ready';
    stale.value = false;
    emit('dependencies', items.value);
  } catch (failure) {
    if (mine !== generation) return;
    error.value = failure;
    if (quietly && status.value === 'ready') stale.value = true;
    else status.value = 'error';
  }
}

const notify = (notice: { kind: 'success'; key: string; params?: Record<string, unknown> } | { kind: 'error'; code: string }): void =>
  void pushToast(notice.kind === 'success' ? { kind: 'success', message: t(notice.key, notice.params ?? {}) } : { kind: 'error', message: t(problemMessageKey(notice.code, (key) => te(key))) });

/** The dialog and the products it offers, read each time it opens (a product may have started or stopped receiving requests). */
const opening = ref(false);
const targets = ref<InternalRequestTarget[]>([]);
const targetsStatus = ref<'loading' | 'ready' | 'error'>('loading');
const openBusy = ref(false);
const openError = ref<string>();
let targetsGeneration = 0;
/** ADR-0125 §1: the agent's notes of this ticket the request may copy, as a move offers them. */
const notes = computed(() => moveNoteChoices(props.ticket.messages, (id) => props.lookup.agentName(id)));
async function loadTargets(): Promise<void> {
  const mine = ++targetsGeneration;
  targetsStatus.value = 'loading';
  try {
    const answer = await api<InternalRequestTargetList | undefined>('/api/internal-request-targets');
    if (mine !== targetsGeneration) return;
    // A request goes to another product (ADR-0110 §2): the ticket's own is never a target, whatever it receives.
    targets.value = (answer?.items ?? []).filter((target) => target.id !== props.ticket.productId);
    targetsStatus.value = 'ready';
  } catch {
    if (mine === targetsGeneration) targetsStatus.value = 'error';
  }
}
function openRequest(): void {
  openError.value = undefined;
  targets.value = [];
  opening.value = true;
  void loadTargets();
}
function closeRequest(): void {
  targetsGeneration += 1;
  opening.value = false;
}
async function submitRequest(request: OpenInternalRequestRequest): Promise<void> {
  if (openBusy.value) return;
  const ticketId = props.ticket.id;
  openBusy.value = true;
  openError.value = undefined;
  try {
    const opened = await api<TicketOpened>(url(ticketId, 'internal-requests'), { method: 'POST', body: request });
    emit('changed');
    if (ticketId !== props.ticket.id) return;
    closeRequest();
    notify({ kind: 'success', key: 'internalRequests.toast.opened', params: { number: opened.number } });
    void load(ticketId, true);
  } catch (failure) {
    if (ticketId === props.ticket.id) openError.value = problemCode(failure);
  } finally {
    openBusy.value = false;
  }
}

/** The interlocutor's message to the other product (ADR-0110 §5); a refusal is a toast and the text stays in the composer. */
const sending = ref<string>();
async function send(dependency: TicketDependency, body: string): Promise<boolean> {
  if (sending.value !== undefined) return false;
  const ticketId = props.ticket.id;
  sending.value = dependency.ticketId;
  try {
    await api(url(ticketId, `dependencies/${encodeURIComponent(dependency.ticketId)}/messages`), { method: 'POST', body: { body } });
    notify({ kind: 'success', key: 'internalRequests.toast.sent', params: { product: dependency.productName } });
    if (ticketId === props.ticket.id) void load(ticketId, true);
    return true;
  } catch (failure) {
    notify({ kind: 'error', code: problemCode(failure) });
    if (ticketId === props.ticket.id) void load(ticketId, true); // the interlocutor may have changed: the card says who answers now
    return false;
  } finally {
    sending.value = undefined;
  }
}

watch(
  () => props.ticket.id,
  (id) => {
    items.value = [];
    stale.value = false;
    closeRequest();
    void load(id);
  },
  { immediate: true },
);
/** A change of the ticket (its assignee, who is the interlocutor; its status) is read with the dependencies again. */
watch(
  () => `${props.ticket.assigneeId ?? ''}|${props.ticket.statusId}`,
  () => void load(props.ticket.id, true),
);

const canOpen = computed(() => canOpenInternalRequest(props.ticket));
/** The state of a request in words, or `undefined` for one the agent cannot read; a seal only for a status, never for a discarded one. */
const stateOf = (dependency: TicketDependency): string | undefined => {
  const key = dependencyStateKey(dependency);
  return key === undefined ? undefined : t(key);
};
const chipText = (dependency: TicketDependency): string => `${dependency.number} · ${stateOf(dependency) ?? dependency.productName}`;
watch(items, (current) => emit('open-dependencies', current.filter(isOpenDependency)), { immediate: true });
defineExpose({ openRequest, send });
</script>

<template>
  <section
    v-if="status === 'error' || stale || items.length > 0"
    id="internal-requests"
    class="requests"
    :class="{ 'requests--wide': wide }"
    data-part="internal-requests"
    :aria-labelledby="headingId"
  >
    <div class="requests__head">
      <h3
        :id="headingId"
        class="requests__title"
      >
        {{ items.length > 0 ? t('internalRequests.panel.titleCount', { count: items.length }) : t('internalRequests.panel.title') }}
      </h3>
      <UiButton
        v-if="canOpen"
        :variant="wide ? 'secondary' : 'quiet'"
        class="requests__open"
        data-part="open-internal-request"
        @click="openRequest"
      >
        <UiIcon
          v-if="!wide"
          name="plus"
          :size="16"
        />
        {{ wide ? t('internalRequests.panel.open') : t('internalRequests.panel.openShort') }}
      </UiButton>
    </div>
    <UiState
      v-if="status === 'error'"
      kind="error"
      :code="problemCode(error)"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          @click="load(ticket.id)"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <p
      v-if="status !== 'error' && stale"
      class="requests__stale"
      role="status"
      data-part="stale"
    >
      {{ t('internalRequests.panel.stale') }}
      <UiButton
        variant="secondary"
        @click="load(ticket.id, true)"
      >
        {{ t('common.retry') }}
      </UiButton>
    </p>
    <ul
      v-if="status !== 'error' && !wide"
      class="requests__chips"
    >
      <li
        v-for="dependency in items"
        :key="dependency.ticketId"
      >
        <button
          type="button"
          class="requests__chip"
          data-part="request-chip"
          :data-dependency-id="dependency.ticketId"
          :data-waiting="waitsOnThisSide(dependency) ? 'true' : undefined"
          :aria-current="selected === dependency.ticketId ? 'true' : undefined"
          :aria-label="t('internalRequests.panel.select', { number: dependency.number, product: dependency.productName, state: stateOf(dependency) ?? dependency.productName })"
          @click="emit('select', dependency.ticketId)"
        >
          {{ chipText(dependency) }}
        </button>
      </li>
    </ul>
    <ul
      v-if="status !== 'error' && wide"
      class="requests__rows"
    >
      <li
        v-for="dependency in items"
        :key="dependency.ticketId"
      >
        <button
          type="button"
          class="requests__row"
          data-part="request-row"
          :data-dependency-id="dependency.ticketId"
          :aria-current="selected === dependency.ticketId ? 'true' : undefined"
          @click="emit('select', dependency.ticketId)"
        >
          <span
            class="requests__product"
            data-part="request-product"
          >{{ dependency.productName }}</span>
          <span
            class="requests__number"
            data-part="request-number"
          >{{ dependency.number }}</span>
          <span
            v-if="stateOf(dependency) !== undefined"
            class="requests__state"
            data-part="request-state"
          >
            <StatusSeal
              v-if="dependency.statusCategory !== null && !dependency.discarded"
              :category="dependency.statusCategory"
              :name="stateOf(dependency) ?? ''"
            />
            <template v-else>{{ stateOf(dependency) }}</template>
          </span>
        </button>
      </li>
    </ul>
  </section>
  <OpenInternalRequestDialog
    v-if="opening"
    :open="opening"
    :number="ticket.number"
    :targets="targets"
    :status="targetsStatus"
    :notes="notes"
    :busy="openBusy"
    :error="openError"
    @submit="submitRequest"
    @retry="loadTargets"
    @close="closeRequest"
  />
</template>

<style scoped>
.requests {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-2) var(--space-4) var(--space-3);
  border-bottom: 1px solid var(--color-line);
}

.requests__head {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-2);
  align-items: center;
}

.requests__title {
  font-size: var(--text-md);
}

.requests__open {
  margin-inline-start: auto;
}

.requests__chips,
.requests__rows {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* The side pane: one line of chips (sunken, a line edge, 6 px corners); waiting on this side is the warning ground and edge, with the words. */
.requests__chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.requests__chip {
  min-block-size: 1.75rem;
  padding: 0 var(--space-2);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink);
  white-space: nowrap;
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.requests__chip[data-waiting='true'] {
  background: var(--color-warning-bg);
  border-color: var(--color-warning-line);
}

.requests__chip:hover {
  border-color: var(--color-line-strong);
}

.requests__chip[aria-current='true'],
.requests__row[aria-current='true'] {
  background: var(--color-selected);
}

/* The wide view: an index of flat 44 px rows. */
.requests__rows {
  display: grid;
}

.requests__rows li + li {
  border-top: 1px solid var(--color-line);
}

.requests__row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  inline-size: 100%;
  min-block-size: var(--tap);
  padding: 0 var(--space-2);
  font: inherit;
  color: var(--color-ink);
  text-align: start;
  background: transparent;
  border: 0;
  cursor: pointer;
}

.requests__row:hover {
  background: var(--color-surface-sunken);
}

.requests__chip:focus-visible,
.requests__row:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.requests__product {
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.requests__number {
  font-family: var(--font-title);
  font-weight: 800;
}

.requests__state {
  display: inline-flex;
  margin-inline-start: auto;
  font-size: var(--text-sm);
  font-weight: 600;
}

.requests__stale {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
</style>
