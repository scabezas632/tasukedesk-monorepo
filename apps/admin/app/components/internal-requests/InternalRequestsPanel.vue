<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import type { AgentTicketView, InternalRequestTarget, InternalRequestTargetList, OpenInternalRequestRequest, TicketDependency, TicketDependencyList, TicketOpened } from '@tasuke/sdk';
import { useNow } from '../../composables/useNow';
import type { Lookup } from '../../utils/directory';
import { cellText } from '../../utils/directory';
import { canOpenInternalRequest, isOpenDependency } from '../../utils/internal-requests';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiState from '../ui/UiState.vue';
import InternalRequestCard from './InternalRequestCard.vue';
import OpenInternalRequestDialog from './OpenInternalRequestDialog.vue';

/**
 * «Solicitudes a otros productos» (ADR-0110 §4, §5), in the ticket: one card per dependency, read from the API, which says what the agent may see of each one and whether they are its
 * interlocutor. A ticket without dependencies shows nothing; «Abrir solicitud a otro producto» is also an action of the ticket that opens this panel's dialog (`openRequest`), so it opens
 * on a ticket whose panel is hidden. It reads the dependencies again after every change and tells the ticket (whose history gained a fact). `open-dependencies` says which ones are open,
 * for the warning before resolving (§3). `focus` brings it into view when the agent came for it (a notice of a reply or a resolution).
 */
const props = withDefaults(defineProps<{ ticket: AgentTicketView; lookup: Lookup; focus?: boolean }>(), { focus: false });
const emit = defineEmits<{ changed: []; 'open-dependencies': [dependencies: TicketDependency[]] }>();
const { t, te } = useI18n();
const api = useApi();
const now = useNow(60_000);
const headingId = useId();
const heading = useTemplateRef<HTMLElement>('heading');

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
const opener = (dependency: TicketDependency): string => cellText(dependency.openedBy, props.lookup.agentName(dependency.openedBy) ?? (dependency.interlocutor.agentId === dependency.openedBy ? dependency.interlocutor.displayName : undefined));
const openCount = computed(() => items.value.filter(isOpenDependency).length);
watch(items, (current) => emit('open-dependencies', current.filter(isOpenDependency)), { immediate: true });
watch(
  [() => props.focus, status],
  async ([focus, current]) => {
    if (!focus || current !== 'ready' || items.value.length === 0) return;
    await nextTick();
    heading.value?.scrollIntoView({ block: 'start' });
    heading.value?.focus({ preventScroll: true });
  },
  { immediate: true },
);
defineExpose({ openRequest });
</script>

<template>
  <section
    v-if="status === 'error' || stale || items.length > 0"
    id="internal-requests"
    class="requests"
    data-part="internal-requests"
    :aria-labelledby="headingId"
  >
    <div class="requests__head">
      <h3
        :id="headingId"
        ref="heading"
        class="requests__title"
        tabindex="-1"
      >
        {{ t('internalRequests.panel.title') }}
      </h3>
      <p
        v-if="items.length > 0"
        class="requests__count"
        data-part="internal-requests-count"
      >
        {{ t('internalRequests.panel.count', { count: openCount, total: items.length }, openCount) }}
      </p>
      <UiButton
        v-if="canOpen"
        variant="quiet"
        class="requests__open"
        data-part="open-internal-request"
        @click="openRequest"
      >
        <UiIcon
          name="plus"
          :size="16"
        />
        {{ t('internalRequests.panel.open') }}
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
      v-if="status !== 'error'"
      class="requests__list"
    >
      <li
        v-for="dependency in items"
        :key="dependency.ticketId"
      >
        <InternalRequestCard
          :dependency="dependency"
          :opener-name="opener(dependency)"
          :customer-name="ticket.contact.displayName"
          :now="now"
          :busy="sending === dependency.ticketId"
          :send="(body) => send(dependency, body)"
        />
      </li>
    </ul>
  </section>
  <OpenInternalRequestDialog
    v-if="opening"
    :open="opening"
    :number="ticket.number"
    :targets="targets"
    :status="targetsStatus"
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
  align-items: baseline;
}

.requests__title {
  font-size: var(--text-md);
}

.requests__count {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.requests__open {
  margin-inline-start: auto;
}

.requests__list {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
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
