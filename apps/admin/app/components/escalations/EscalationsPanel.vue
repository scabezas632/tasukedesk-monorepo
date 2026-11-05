<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import type { AgentMe, AgentTicketView, Escalation, EscalationQueue, EscalationSummary } from '@tasuke/sdk';
import { useNow } from '../../composables/useNow';
import type { Lookup } from '../../utils/directory';
import { createEscalationRunner } from '../../utils/escalation-runner';
import { escalationCapabilities, escalationTargets, escalationTicketsUrl, isDialogActionKind, isOpenEscalation, linkCandidates, mustActOnEscalation, openEscalationsFirst, readEscalationRows, storeEscalationRows, ticketLinkErrorKey } from '../../utils/escalations';
import type { EscalationAction } from '../../utils/escalations';
import { problemCode, problemMessageKey, problemReason } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';
import EscalateDialog from './EscalateDialog.vue';
import EscalationActionDialog from './EscalationActionDialog.vue';
import LinkEscalationDialog from './LinkEscalationDialog.vue';
import TicketEscalationRow from './TicketEscalationRow.vue';

/**
 * The escalations of the open ticket (ADR-0055), in the ticket itself: the help desk answers the questions of the specialists here, and the team of an escalation works it from here
 * too. «Derivar» is an action of the ticket that opens this panel's dialog (`openEscalate`); so is «Vincular a una derivación abierta» (ADR-0066 §7,
 * `openLink`). Both dialogs sit outside the panel, so they open on a ticket whose panel is hidden. A ticket without escalations shows nothing. It reads the escalations of the ticket again after every change and tells the ticket, whose status the API moves on its own (ADR-0055 §5).
 * Each escalation is a row that opens (`TicketEscalationRow`), the open ones first: it starts open only when the viewer must act on it, and a click overrides that.
 * `focus` brings it into view when the agent came for it (a notice of a new escalation), on the escalation they must act on, or else the first open one, opened if it had to be.
 */
/**
 * `relatedCount`: how many tickets are related with this one (ADR-0076 §2); «Derivar» says they will be linked too.
 * `footAction`: the pane already shows its one `action` button (the reply, in the foot or in its open composer), so nothing here takes that weight.
 */
const props = withDefaults(defineProps<{ ticket: AgentTicketView; me: AgentMe; lookup: Lookup; focus?: boolean; relatedCount?: number; footAction?: boolean }>(), { focus: false, relatedCount: 0, footAction: false });
const emit = defineEmits<{ changed: []; 'open-count': [count: number] }>();
const { t, te } = useI18n();
/** The time the SLA badges of the escalations read, so they age while the ticket stays open (ADR-0058 §6). Imported like the ticket's own, which hosts the panel. */
const now = useNow();
const api = useApi();
const headingId = useId();
const heading = useTemplateRef<HTMLElement>('heading');

const items = ref<Escalation[]>([]);
const status = ref<'loading' | 'ready' | 'error'>('loading');
const error = ref<unknown>();
/** A quiet read after a change failed: what is shown stays, with a notice that it may be out of date, instead of an error in its place. */
const stale = ref(false);
let generation = 0;

const mustAct = (escalation: Escalation): boolean => mustActOnEscalation(escalationCapabilities(props.me, escalation));
/** What the agent chose by hand, kept through the reads of this ticket and a reload. */
const chosen = ref<Record<string, boolean>>({});
/** The rows that opened by themselves. One stays open once the viewer has acted on it (they answered, or resolved), so it never closes under them. */
const openedAlone = ref<ReadonlySet<string>>(new Set());
const isRowOpen = (escalation: Escalation): boolean => chosen.value[escalation.id] ?? openedAlone.value.has(escalation.id);
function setRow(id: string, open: boolean): void {
  chosen.value = { ...chosen.value, [id]: open };
  storeEscalationRows(props.me.id, props.ticket.id, chosen.value);
}

async function load(ticketId: string, quietly = false): Promise<void> {
  const mine = ++generation;
  if (!quietly) status.value = 'loading';
  try {
    const answer = await api<{ items?: Escalation[] } | undefined>(`/api/tickets/${encodeURIComponent(ticketId)}/escalations`);
    if (mine !== generation) return;
    items.value = answer?.items ?? [];
    openedAlone.value = new Set([...openedAlone.value, ...items.value.filter(mustAct).map((escalation) => escalation.id)]);
    status.value = 'ready';
    stale.value = false;
  } catch (failure) {
    if (mine !== generation) return;
    error.value = failure;
    if (quietly && status.value === 'ready') stale.value = true;
    else status.value = 'error';
  }
}

const notify = (notice: { kind: 'success'; key: string } | { kind: 'error'; code: string }): void =>
  void pushToast(notice.kind === 'success' ? { kind: 'success', message: t(notice.key) } : { kind: 'error', message: t(problemMessageKey(notice.code, (key) => te(key))) });

const runner = createEscalationRunner({
  api: (url, options) => api(url, options as never),
  notify,
  onChanged: () => {
    void load(props.ticket.id, true);
    emit('changed');
  },
});

const targets = computed(() => escalationTargets(props.lookup.teams(), props.ticket.productId));

const escalating = ref(false);
const escalateBusy = ref(false);
const escalateError = ref<string>();
function openEscalate(): void {
  escalateError.value = undefined;
  escalating.value = true;
}
async function escalate(request: { teamId: string; reason: string; summary: string }): Promise<void> {
  if (escalateBusy.value) return;
  const ticketId = props.ticket.id;
  escalateBusy.value = true;
  escalateError.value = undefined;
  try {
    await api(`/api/tickets/${encodeURIComponent(ticketId)}/escalations`, { method: 'POST', body: request });
    emit('changed'); // the API may have moved the ticket's status even when the agent is on another ticket by now
    if (ticketId !== props.ticket.id) return;
    escalating.value = false;
    notify({ kind: 'success', key: 'escalations.toast.created' });
    void load(ticketId, true);
  } catch (failure) {
    if (ticketId === props.ticket.id) escalateError.value = problemCode(failure);
  } finally {
    escalateBusy.value = false;
  }
}

/** «Mis derivaciones», «Todas» (ADR-0062), is read a page of 100 at a time and five pages at most: the choice says when more were left out. */
const LINK_PAGE_SIZE = 100;
const LINK_MAX_PAGES = 5;
const linking = ref(false);
const linkStatus = ref<'loading' | 'ready' | 'error'>('loading');
const linkChoices = ref<EscalationSummary[]>([]);
const linkTruncatedAt = ref<number>();
const linkBusy = ref(false);
const linkErrorKey = ref<string>();
let linkGeneration = 0;

const ticketsLabel = (escalation: EscalationSummary): string => {
  const first = escalation.ticketIds[0];
  const number = escalation.tickets.find((ticket) => ticket.id === first)?.number ?? '';
  const others = escalation.ticketIds.length - 1;
  return others > 0 ? t('escalations.link.more', { number, count: others }) : number;
};
const linkOptions = computed(() =>
  linkChoices.value.map((escalation) => ({ value: escalation.id, label: t('escalations.link.option', { team: props.lookup.teamName(escalation.teamId) ?? '', tickets: ticketsLabel(escalation) }) })),
);

async function openLink(): Promise<void> {
  const mine = ++linkGeneration;
  const ticket = props.ticket;
  linking.value = true;
  linkStatus.value = 'loading';
  linkChoices.value = [];
  linkTruncatedAt.value = undefined;
  linkErrorKey.value = undefined;
  try {
    const read: EscalationSummary[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: Record<string, string | number> = { scope: 'all', limit: LINK_PAGE_SIZE, ...(cursor === null ? {} : { cursor }) };
      const page: EscalationQueue = await api<EscalationQueue>('/api/me/escalations', { query });
      if (mine !== linkGeneration) return;
      read.push(...page.items);
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null && pages < LINK_MAX_PAGES);
    linkChoices.value = linkCandidates(ticket, read);
    linkTruncatedAt.value = cursor === null ? undefined : read.length;
    linkStatus.value = 'ready';
  } catch {
    if (mine === linkGeneration) linkStatus.value = 'error';
  }
}

function closeLink(): void {
  linkGeneration += 1;
  linking.value = false;
}

async function link(escalationId: string): Promise<void> {
  if (linkBusy.value) return;
  const ticketId = props.ticket.id;
  linkBusy.value = true;
  linkErrorKey.value = undefined;
  try {
    const answer = await api<{ linked?: boolean } | undefined>(escalationTicketsUrl(escalationId), { method: 'POST', body: { ticketId } });
    emit('changed'); // linking may move the ticket's status (ADR-0066 §3)
    if (ticketId !== props.ticket.id) return;
    closeLink();
    notify({ kind: 'success', key: answer?.linked === false ? 'escalations.toast.alreadyLinked' : 'escalations.toast.linked' });
    void load(ticketId, true);
  } catch (failure) {
    if (ticketId === props.ticket.id) linkErrorKey.value = ticketLinkErrorKey(problemCode(failure), problemReason(failure), (key) => te(key));
  } finally {
    linkBusy.value = false;
  }
}

watch(
  () => props.ticket.id,
  (id) => {
    items.value = [];
    chosen.value = readEscalationRows(props.me.id, id);
    openedAlone.value = new Set();
    stale.value = false;
    escalating.value = false;
    closeLink();
    runner.close();
    void load(id);
  },
  { immediate: true },
);
const ordered = computed(() => openEscalationsFirst(items.value));
const openCount = computed(() => items.value.filter((escalation) => isOpenEscalation(escalation.state)).length);
/** The pane has one `action` button: the foot's when it shows one, or else the first row in sight the viewer must act on. */
const primaryRow = computed(() => (props.footAction ? undefined : ordered.value.find((escalation) => isRowOpen(escalation) && mustAct(escalation))?.id));
watch(openCount, (count) => emit('open-count', count), { immediate: true });
watch(
  [() => props.focus, status],
  async ([focus, current]) => {
    if (!focus || current !== 'ready') return;
    const target = ordered.value.find(mustAct) ?? ordered.value[0];
    if (target !== undefined && !isRowOpen(target)) setRow(target.id, true);
    await nextTick();
    heading.value?.scrollIntoView({ block: 'start' });
    const toggle = heading.value?.closest('section')?.querySelector<HTMLElement>(`[data-escalation-id="${target?.id ?? ''}"] [data-part="escalation-toggle"]`);
    (toggle ?? heading.value)?.focus({ preventScroll: true });
  },
  { immediate: true },
);

const acting = computed(() => items.value.find((escalation) => escalation.id === runner.state.dialog?.escalationId));
const redirectTargets = computed(() => (acting.value === undefined ? [] : escalationTargets(props.lookup.teams(), acting.value.productId, acting.value.teamId)));
/** «Derivar» is one of the ticket's actions (`TicketActions`); the dialog and the request are the panel's, which shows the new escalation. */
defineExpose({ openEscalate, openLink });
const submitAction = (action: EscalationAction): void => {
  const target = runner.state.dialog?.escalationId;
  if (target !== undefined) void runner.run(target, action);
};
</script>

<template>
  <!-- Only a ticket with escalations (or one whose escalations could not be read) shows the panel: the first message of any other stays right under the actions. -->
  <section
    v-if="status === 'error' || stale || items.length > 0"
    id="escalations"
    class="escalations"
    data-part="escalations"
    :aria-labelledby="headingId"
  >
    <div class="escalations__head">
      <h3
        :id="headingId"
        ref="heading"
        class="escalations__title"
        tabindex="-1"
      >
        {{ t('escalations.panel.title') }}
      </h3>
      <p
        v-if="items.length > 0"
        class="escalations__count"
        data-part="escalations-count"
      >
        {{ t('escalations.panel.count', { count: openCount, total: items.length }, openCount) }}
      </p>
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
      class="escalations__stale"
      role="status"
      data-part="stale"
    >
      {{ t('escalations.stale') }}
      <UiButton
        variant="secondary"
        @click="load(ticket.id, true)"
      >
        {{ t('common.retry') }}
      </UiButton>
    </p>
    <ul
      v-if="status !== 'error'"
      class="escalations__list"
    >
      <li
        v-for="escalation in ordered"
        :key="escalation.id"
      >
        <TicketEscalationRow
          :escalation="escalation"
          :me="me"
          :lookup="lookup"
          :now="now"
          :open="isRowOpen(escalation)"
          :primary="primaryRow === escalation.id"
          :busy="runner.state.busy"
          :send="(action) => runner.run(escalation.id, action)"
          @toggle="setRow(escalation.id, !isRowOpen(escalation))"
          @take="runner.run(escalation.id, { kind: 'take' })"
          @act="(kind) => runner.open(escalation.id, kind)"
        />
      </li>
    </ul>
  </section>
  <LinkEscalationDialog
      v-if="linking"
      :open="linking"
      :status="linkStatus"
      :options="linkOptions"
      :truncated-at="linkTruncatedAt"
      :busy="linkBusy"
      :error-key="linkErrorKey"
      @submit="link"
      @close="closeLink"
    />
  <EscalateDialog
      v-if="escalating"
      :open="escalating"
      :teams="targets"
      :related-count="relatedCount"
      :busy="escalateBusy"
      :error="escalateError"
      @submit="escalate"
      @close="escalating = false"
    />
    <EscalationActionDialog
      v-if="runner.state.dialog !== undefined"
      :kind="runner.state.dialog !== undefined && isDialogActionKind(runner.state.dialog.kind) ? runner.state.dialog.kind : undefined"
      :teams="redirectTargets"
      :busy="runner.state.busy"
      :error="runner.state.error"
      @submit="submitAction"
      @close="runner.close()"
    />
</template>

<style scoped>
.escalations {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  padding: var(--space-2) var(--space-4) var(--space-1);
  border-bottom: 1px solid var(--color-line);
}


.escalations__head {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-2);
  align-items: baseline;
}

.escalations__title {
  font-size: var(--text-md);
}

.escalations__count {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.escalations__list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.escalations__stale {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
</style>
