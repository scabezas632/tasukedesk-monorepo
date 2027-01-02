<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { Escalation } from '@tasuke/sdk';
import AssignEscalationDialog from '../../components/escalations/AssignEscalationDialog.vue';
import CommonReplyDialog from '../../components/tickets/CommonReplyDialog.vue';
import EscalationActionDialog from '../../components/escalations/EscalationActionDialog.vue';
import EscalationCard from '../../components/escalations/EscalationCard.vue';
import ConfigDialog from '../../components/config/ConfigDialog.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiIcon from '../../components/ui/UiIcon.vue';
import UiNotice from '../../components/ui/UiNotice.vue';
import UiState from '../../components/ui/UiState.vue';
import { createEscalationRunner } from '../../utils/escalation-runner';
import { canReplyToEscalationTickets, canUnlinkTicket, escalationAssignees, escalationTargets, escalationTicketsUrl, isDialogActionKind, isOriginTicket, ticketLinkErrorKey } from '../../utils/escalations';
import type { EscalationAction } from '../../utils/escalations';
import { problemCode, problemMessageKey, problemReason } from '../../utils/problem';
import { productToFollow } from '../../utils/product-address';
import { pushToast } from '../../utils/toasts';
import { ticketTitle } from '../../utils/ticket-people';

/**
 * One escalation (ADR-0055), where its team works it: the escalation in full with the actions the agent may take, and the ticket it is about, which opens read only for the target
 * team (ADR-0055 §6). After a redirect the escalation is no longer this team's, so the agent goes back to the queue. It lists every linked ticket, the origin one marked, and lets the
 * help desk unlink the others while it is open (ADR-0066 §5, §7). The team it is at and the supervisors of the product assign it to a member of that team and release it back to its queue,
 * after a confirmation (ADR-0071 §8, §9). The help desk answers every linked ticket at once from «Responder a todos los tickets» (ADR-0076 §3, §8).
 */
const { t, te } = useI18n();
const route = useRoute();
const api = useApi();
const { agent, productList, productId, selectProduct } = useWorkspace();
const { lookup, ready } = useDirectory();
/** The time the SLA badge of the escalation reads (ADR-0058 §6). */
const now = useNow();
useHead({ title: () => t('escalations.queue.title') });

const id = computed(() => (typeof route.params.id === 'string' ? route.params.id : ''));
const escalation = ref<Escalation>();
const status = ref<'loading' | 'ready' | 'error'>('loading');
const error = ref<unknown>();
/** A quiet read after a change failed: the escalation stays in view with a notice that it may be out of date, never an error in its place (the change was made). */
const stale = ref(false);
/** The tickets of the escalation by id, as the escalation names them: their number and what they are about (the subject, or the excerpt), or `null` when it does not name one. */
const tickets = computed<Record<string, { number: string; subject: string | null } | null>>(() => {
  const found = escalation.value;
  if (found === undefined) return {};
  const named = new Map(found.tickets.map((ticket) => [ticket.id, { number: ticket.number, subject: ticketTitle(ticket, t) || null }]));
  return Object.fromEntries(found.ticketIds.map((ticketId) => [ticketId, named.get(ticketId) ?? null]));
});
/**
 * The product in use follows the escalation on screen (`productToFollow`), once per escalation opened: its teams and people are named from the directory of the product in use. It waits
 * for the products of the agent, which a page opened by its address may read after the escalation. A watch, and not part of `load`, so an answer that arrives after the agent left
 * (choosing another product, for one) changes nothing.
 */
watch(
  () => (productList.value.length === 0 ? undefined : escalation.value?.id),
  () => {
    const next = escalation.value === undefined ? undefined : productToFollow(productList.value, productId.value, escalation.value.productId);
    if (next !== undefined) selectProduct(next);
  },
);
const ticketsHeadingId = useId();
let generation = 0;

async function load(quietly = false): Promise<void> {
  const mine = ++generation;
  if (!quietly) status.value = 'loading';
  try {
    const found = await api<Escalation>(`/api/escalations/${encodeURIComponent(id.value)}`);
    if (mine !== generation) return;
    escalation.value = found;
    status.value = 'ready';
    stale.value = false;
  } catch (failure) {
    if (mine !== generation) return;
    error.value = failure;
    if (quietly && status.value === 'ready' && escalation.value !== undefined) stale.value = true;
    else status.value = 'error';
  }
}
watch(
  id,
  () => {
    stale.value = false;
    void load();
  },
  { immediate: true },
);

const runner = createEscalationRunner({
  api: (url, options) => api(url, options as never),
  notify: (notice) => void pushToast(notice.kind === 'success' ? { kind: 'success', message: t(notice.key) } : { kind: 'error', message: t(problemMessageKey(notice.code, (key) => te(key))) }),
  onChanged: () => void load(true),
});
const queuePath = computed(() => (escalation.value === undefined ? '/escalations' : `/escalations?teamId=${encodeURIComponent(escalation.value.teamId)}`));
async function submit(action: EscalationAction): Promise<void> {
  const target = escalation.value;
  if (target === undefined) return;
  const from = queuePath.value;
  if ((await runner.run(target.id, action)) && action.kind === 'redirect') await navigateTo(from);
}
/** A note, a question or an answer written in the composer of the activity: whether it went through, so the composer clears its text. */
const write = (action: EscalationAction): Promise<boolean> => (escalation.value === undefined ? Promise.resolve(false) : runner.run(escalation.value.id, action));
const openAction = (kind: EscalationAction['kind']): void => {
  if (escalation.value !== undefined) runner.open(escalation.value.id, kind);
};
/** The ticket the help desk asked to unlink, waiting for the confirmation; the refusal of the API is said in the same dialog. */
const unlinking = ref<{ ticketId: string; number: string }>();
const unlinkBusy = ref(false);
const unlinkErrorKey = ref<string>();
const unlinkable = (ticketId: string): boolean => agent.value !== undefined && escalation.value !== undefined && canUnlinkTicket(agent.value, escalation.value, ticketId);
function askUnlink(ticketId: string): void {
  unlinkErrorKey.value = undefined;
  unlinking.value = { ticketId, number: tickets.value[ticketId]?.number ?? '' };
}
async function unlink(): Promise<void> {
  const target = escalation.value;
  const asked = unlinking.value;
  if (target === undefined || asked === undefined || unlinkBusy.value) return;
  unlinkBusy.value = true;
  unlinkErrorKey.value = undefined;
  try {
    const answer = await api<{ unlinked?: boolean } | undefined>(escalationTicketsUrl(target.id, asked.ticketId), { method: 'DELETE' });
    unlinking.value = undefined;
    pushToast({ kind: 'success', message: t(answer?.unlinked === false ? 'escalations.toast.alreadyUnlinked' : 'escalations.toast.unlinked') });
    void load(true);
  } catch (failure) {
    unlinkErrorKey.value = ticketLinkErrorKey(problemCode(failure), problemReason(failure), (key) => te(key));
  } finally {
    unlinkBusy.value = false;
  }
}
const redirectTargets = computed(() => (escalation.value === undefined ? [] : escalationTargets(lookup.value.teams(), escalation.value.productId, escalation.value.teamId)));
/** The dialog on screen, by what it asks: words (a text action), an assignee, or the confirmation of a release. */
const dialogKind = computed(() => runner.state.dialog?.kind);
const textKind = computed(() => (dialogKind.value !== undefined && isDialogActionKind(dialogKind.value) ? dialogKind.value : undefined));
const assignees = computed(() => (escalation.value === undefined ? [] : escalationAssignees(lookup.value, escalation.value, agent.value?.id)));
function assign(agentId: string): void {
  if (escalation.value !== undefined) void runner.run(escalation.value.id, { kind: 'assign', agentId });
}
/** «Responder a todos los tickets»: the common reply of the escalation's group, for its help desk. */
const replyingAll = ref(false);
const canReplyAll = computed(() => agent.value !== undefined && escalation.value !== undefined && canReplyToEscalationTickets(agent.value, escalation.value));
const productName = computed(() => productList.value.find((product) => product.id === escalation.value?.productId)?.name);
function release(): void {
  if (escalation.value !== undefined) void runner.run(escalation.value.id, { kind: 'release' });
}
</script>

<template>
  <section class="escalation-page">
    <nav class="escalation-page__bar">
      <NuxtLink
        class="escalation-page__back"
        data-part="back"
        :to="queuePath"
      >
        <UiIcon
          name="arrow-left"
          :size="18"
        />
        {{ t('escalations.detail.back') }}
      </NuxtLink>
    </nav>
    <UiState
      v-if="status === 'loading' || !ready || agent === undefined"
      kind="loading"
      :title="t('escalations.detail.loading')"
    />
    <UiState
      v-else-if="status === 'error' || escalation === undefined"
      kind="error"
      pose="searching"
      :code="problemCode(error)"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          @click="load()"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <template v-else>
      <p
        v-if="stale"
        class="escalation-page__stale"
        role="status"
        data-part="stale"
      >
        {{ t('escalations.stale') }}
        <UiButton
          variant="secondary"
          @click="load(true)"
        >
          {{ t('common.retry') }}
        </UiButton>
      </p>
      <EscalationCard
        :escalation="escalation"
        :me="agent"
        :lookup="lookup"
        :now="now"
        :busy="runner.state.busy"
        :heading-level="2"
        staffing
        raised
        :send="write"
        @take="runner.run(escalation.id, { kind: 'take' })"
        @act="openAction"
        @assign="openAction('assign')"
        @release="openAction('release')"
      >
        <template #ticket="{ subheading }">
          <section
            class="tickets"
            :aria-labelledby="ticketsHeadingId"
          >
            <component
              :is="`h${String(subheading)}`"
              :id="ticketsHeadingId"
              class="tickets__title"
            >
              {{ t('escalations.detail.tickets') }}
            </component>
            <ul
              class="tickets__list"
              :aria-label="t('escalations.detail.tickets')"
            >
              <li
                v-for="ticketId in escalation.ticketIds"
                :key="ticketId"
                class="tickets__row"
                :data-linked-ticket="ticketId"
              >
                <span class="tickets__what">
                  <span class="tickets__line">
                    <NuxtLink
                      v-if="tickets[ticketId]"
                      class="tickets__number"
                      data-part="ticket-link"
                      :to="`/inbox/${ticketId}#escalations`"
                    >
                      {{ t('escalations.detail.ticket', { number: tickets[ticketId]?.number ?? '' }) }}
                    </NuxtLink>
                    <span
                      v-if="isOriginTicket(escalation, ticketId)"
                      class="tickets__origin"
                      data-part="origin"
                    >{{ t('escalations.detail.origin') }}</span>
                  </span>
                  <span
                    v-if="tickets[ticketId]?.subject"
                    class="tickets__subject"
                  >{{ tickets[ticketId]?.subject }}</span>
                  <span
                    v-if="tickets[ticketId] === null"
                    class="tickets__muted"
                  >{{ t('escalations.detail.ticketUnavailable') }}</span>
                </span>
                <UiButton
                  v-if="unlinkable(ticketId)"
                  variant="quiet"
                  class="tickets__unlink"
                  data-part="unlink"
                  :aria-label="t('escalations.unlink.label', { number: tickets[ticketId]?.number ?? '' })"
                  @click="askUnlink(ticketId)"
                >
                  {{ t('escalations.unlink.action') }}
                </UiButton>
              </li>
            </ul>
            <UiButton
              v-if="canReplyAll"
              variant="secondary"
              class="tickets__reply-all"
              data-part="reply-all"
              @click="replyingAll = true"
            >
              {{ t('escalations.detail.replyAll') }}
            </UiButton>
          </section>
        </template>
      </EscalationCard>
      <CommonReplyDialog
        v-if="replyingAll"
        :key="`common-reply-${escalation.id}`"
        open
        :escalation="escalation"
        :me="agent"
        :lookup="lookup"
        :product-name="productName"
        @close="replyingAll = false"
      />
      <EscalationActionDialog
        v-if="textKind !== undefined"
        :kind="textKind"
        :teams="redirectTargets"
        :busy="runner.state.busy"
        :error="runner.state.error"
        @submit="submit"
        @close="runner.close()"
      />
      <AssignEscalationDialog
        v-if="dialogKind === 'assign'"
        open
        :agents="assignees"
        :busy="runner.state.busy"
        :error="runner.state.error"
        @submit="assign"
        @close="runner.close()"
      />
      <ConfigDialog
        v-if="dialogKind === 'release'"
        open
        :title="t('escalations.release.title')"
        :submit-label="t('escalations.release.submit')"
        :busy="runner.state.busy"
        :error="runner.state.error"
        @submit="release"
        @close="runner.close()"
      >
        <p>{{ t('escalations.release.confirm', { team: lookup.teamName(escalation.teamId) ?? '—' }) }}</p>
      </ConfigDialog>
      <ConfigDialog
        v-if="unlinking !== undefined"
        :open="unlinking !== undefined"
        :title="t('escalations.unlink.title')"
        :submit-label="t('escalations.unlink.submit')"
        :busy="unlinkBusy"
        @submit="unlink"
        @close="unlinking = undefined"
      >
        <p>{{ t('escalations.unlink.confirm', { number: unlinking.number }) }}</p>
        <UiNotice
          v-if="unlinkErrorKey"
          tone="error"
          data-part="link-error"
        >
          {{ t(unlinkErrorKey) }}
        </UiNotice>
      </ConfigDialog>
    </template>
  </section>
</template>

<style scoped>
.escalation-page {
  display: grid;
  align-content: start;
  gap: var(--space-3);
  min-width: 0;
  max-width: 72rem;
  padding: var(--space-3) var(--space-4);
}

.escalation-page__back {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-weight: 600;
}

/* The tickets of the escalation: rows split by a rule, the number in the title face, the origin marked in words. */
.tickets {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.tickets__title {
  margin: 0;
  font-family: var(--font-title);
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--color-ink-muted);
}

.tickets__list {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.tickets__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1) var(--space-2);
  padding-block: var(--space-2);
  border-bottom: 1px solid var(--color-line);
}

.tickets__row:first-child {
  border-top: 1px solid var(--color-line);
}

.tickets__what {
  display: grid;
  gap: 0.125rem;
  flex: 1 1 12rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.tickets__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
}

.tickets__number {
  font-family: var(--font-title);
  font-weight: 800;
  font-variant-numeric: tabular-nums lining-nums;
}

.tickets__subject {
  color: var(--color-ink);
}

.tickets__origin {
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 600;
  line-height: 1.25rem;
  color: var(--color-ink);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.tickets__muted {
  color: var(--color-ink-muted);
}

.tickets__reply-all {
  justify-self: start;
  margin-top: var(--space-1);
}

.escalation-page__stale {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}
</style>
