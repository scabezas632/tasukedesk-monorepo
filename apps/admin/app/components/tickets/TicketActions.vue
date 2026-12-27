<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { AgentTicketView } from '@tasuke/sdk';
import { restoreDeadline } from '../../utils/triage';
import { notEscalatableReason } from '../../utils/escalations';
import type { capabilitiesOf } from '../../utils/ticket-capabilities';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The actions of an open ticket, in the top bar of the detail: «Derivar» in sight, and the rare ones (link to an open escalation, relate with another ticket, reply to the related ones, discard, restore) behind «Más acciones». It shows what the agent may do and nothing
 * else; the API decides. A «Derivar» that cannot be used is shown disabled, with why in words on a line of its own under the bar. It does not talk to the API: it asks its parent through
 * events. The fields of the ticket (topic, priority, assignee, status) are the header's (`TicketFields`).
 */
const props = withDefaults(
  defineProps<{
    ticket: AgentTicketView;
    now: number;
    capabilities: ReturnType<typeof capabilitiesOf>;
    busy: boolean;
    /** «Vincular a una derivación abierta» (ADR-0066 §7): the owner help desk, on a ticket that takes escalations (`canLinkTicket`). */
    canLink?: boolean;
    /** «Relacionar con otro ticket» (ADR-0076 §8): the owner help desk, on a ticket that takes relations (`canRelateTickets`). */
    canRelate?: boolean;
    /** «Responder a los relacionados» (ADR-0076 §8): the owner help desk, on a ticket with related tickets that takes replies. */
    canReplyRelated?: boolean;
    /** «Abrir solicitud a otro producto» (ADR-0110 §2): any ticket the agent reads, except a closed or discarded one (`canOpenInternalRequest`). */
    canOpenInternalRequest?: boolean;
    /** «Mover a otro producto» (ADR-0095 section 9): the owner help desk, on a ticket still being worked (`canMoveTicket`). */
    canMove?: boolean;
    /** «Vincular a un comunicado» (ADR-0173 §5): the owner help desk, on a ticket that takes relations. */
    canLinkBulletin?: boolean;
    /** «Quitar del comunicado»: the owner help desk, while the ticket has one. */
    canUnlinkBulletin?: boolean;
    /** «Responder a los vinculados al comunicado»: the owner help desk, on a ticket that takes replies, when its bulletin has more of its product. */
    canReplyLinked?: boolean;
  }>(),
  { canLink: false, canRelate: false, canReplyRelated: false, canOpenInternalRequest: false, canMove: false, canLinkBulletin: false, canUnlinkBulletin: false, canReplyLinked: false },
);
const emit = defineEmits<{
  discard: [reason: 'SPAM' | 'AUTOMATED' | 'NOT_SUPPORT'];
  restore: [];
  escalate: [];
  link: [];
  relate: [];
  'reply-related': [];
  'reply-linked': [];
  'open-internal-request': [];
  move: [];
  'link-bulletin': [];
  'unlink-bulletin': [];
  'toggle-survey-suppress': [];
}>();
const { t } = useI18n();
const escalateWhyId = useId();
const escalateBlocked = computed(() => notEscalatableReason(props.ticket));

const discarding = ref(false);
const reason = ref('');
/** Computed, so the labels follow the language when the agent switches it with the dialog's parent still mounted. */
const reasonOptions = computed(() => (['SPAM', 'AUTOMATED', 'NOT_SUPPORT'] as const).map((value) => ({ value, label: t(`tickets.discard.reason.${value}`) })));
/** A ticket moved to another product (`MOVED`, ADR-0095 section 3) is never restored: the API refuses it (`TICKET_NOT_RESTORABLE`). */
const canRestoreNow = computed(
  () => props.capabilities.restore && props.ticket.discard !== null && props.ticket.discard.reason !== 'MOVED' && !restoreDeadline(props.ticket.discard.discardedAt, props.now).expired,
);
/** The menu is there only when it holds something: on a phone the bar keeps its room for the way back and the arrows. */
const hasMore = computed(() => props.canLink || props.canRelate || props.canReplyRelated || props.canOpenInternalRequest || props.canMove || props.canLinkBulletin || props.canUnlinkBulletin || props.canReplyLinked || props.capabilities.discard || props.capabilities.surveySuppress || canRestoreNow.value);

function askDiscard(close: () => void): void {
  close();
  discarding.value = true;
}

function askLink(close: () => void): void {
  close();
  emit('link');
}

function askRelate(close: () => void): void {
  close();
  emit('relate');
}

function askReplyRelated(close: () => void): void {
  close();
  emit('reply-related');
}

function askReplyLinked(close: () => void): void {
  close();
  emit('reply-linked');
}

function askInternalRequest(close: () => void): void {
  close();
  emit('open-internal-request');
}

function askMove(close: () => void): void {
  close();
  emit('move');
}

function askLinkBulletin(close: () => void): void {
  close();
  emit('link-bulletin');
}

function askUnlinkBulletin(close: () => void): void {
  close();
  emit('unlink-bulletin');
}

function askRestore(close: () => void): void {
  close();
  emit('restore');
}

function confirmDiscard(): void {
  if (reason.value === '') return;
  emit('discard', reason.value as 'SPAM' | 'AUTOMATED' | 'NOT_SUPPORT');
  discarding.value = false;
  reason.value = '';
}

function cancelDiscard(): void {
  discarding.value = false;
  reason.value = '';
}
</script>

<template>
  <div
    v-if="capabilities.escalate || hasMore"
    class="actions"
    role="group"
    :aria-label="t('tickets.actions.label')"
  >
    <UiButton
      v-if="capabilities.escalate"
      variant="secondary"
      class="actions__escalate"
      data-part="escalate"
      :disabled="busy || escalateBlocked !== undefined"
      :aria-describedby="escalateBlocked === undefined ? undefined : escalateWhyId"
      @click="emit('escalate')"
    >
      {{ t('escalations.panel.escalate') }}
    </UiButton>
    <UiMenu
      v-if="hasMore"
      :label="t('tickets.actions.more')"
      part="more-actions"
      floating
      panel-class="actions__panel"
    >
      <template #trigger>
        <span
          class="actions__dots"
          aria-hidden="true"
        >⋯</span>
      </template>
      <template #default="{ close }">
        <div class="menu__items">
          <UiButton
            v-if="canLink"
            variant="quiet"
            data-part="link-escalation"
            :disabled="busy"
            @click="askLink(close)"
          >
            {{ t('escalations.link.action') }}
          </UiButton>
          <UiButton
            v-if="canRelate"
            variant="quiet"
            data-part="relate-ticket"
            :disabled="busy"
            @click="askRelate(close)"
          >
            {{ t('tickets.related.relate.action') }}
          </UiButton>
          <UiButton
            v-if="canLinkBulletin"
            variant="quiet"
            data-part="link-bulletin"
            :disabled="busy"
            @click="askLinkBulletin(close)"
          >
            {{ t(`shirase.bulletins.choose.${ticket.bulletinId === null ? 'action' : 'other'}`) }}
          </UiButton>
          <UiButton
            v-if="canUnlinkBulletin"
            variant="quiet"
            data-part="unlink-bulletin"
            :disabled="busy"
            @click="askUnlinkBulletin(close)"
          >
            {{ t('shirase.bulletins.choose.unlink') }}
          </UiButton>
          <UiButton
            v-if="canReplyRelated"
            variant="quiet"
            data-part="reply-related"
            :disabled="busy"
            @click="askReplyRelated(close)"
          >
            {{ t('tickets.related.replyAll') }}
          </UiButton>
          <UiButton
            v-if="canReplyLinked"
            variant="quiet"
            data-part="reply-linked"
            :disabled="busy"
            @click="askReplyLinked(close)"
          >
            {{ t('tickets.commonReply.bulletin.title') }}
          </UiButton>
          <UiButton
            v-if="canOpenInternalRequest"
            variant="quiet"
            data-part="open-internal-request"
            :disabled="busy"
            @click="askInternalRequest(close)"
          >
            {{ t('internalRequests.action') }}
          </UiButton>
          <UiButton
            v-if="canMove"
            variant="quiet"
            data-part="move-to-product"
            :disabled="busy"
            @click="askMove(close)"
          >
            {{ t('tickets.actions.move') }}
          </UiButton>
          <UiButton
            v-if="capabilities.surveySuppress"
            variant="quiet"
            data-part="survey-suppress"
            :disabled="busy"
            @click="() => { close(); emit('toggle-survey-suppress'); }"
          >
            {{ ticket.satisfactionSurveySuppressed ? t('tickets.actions.allowSurvey') : t('tickets.actions.skipSurvey') }}
          </UiButton>
          <UiButton
            v-if="capabilities.discard"
            variant="quiet"
            data-part="discard"
            :disabled="busy"
            @click="askDiscard(close)"
          >
            {{ t('tickets.actions.discard') }}
          </UiButton>
          <UiButton
            v-if="canRestoreNow"
            variant="quiet"
            data-part="restore"
            :disabled="busy"
            @click="askRestore(close)"
          >
            {{ t('tickets.actions.restore') }}
          </UiButton>
        </div>
      </template>
    </UiMenu>
    <p
      v-if="capabilities.escalate && escalateBlocked"
      :id="escalateWhyId"
      class="actions__why"
      data-part="escalate-blocked"
    >
      {{ t(`escalations.panel.notEscalatable.${escalateBlocked}`) }}
    </p>

    <UiDialog
      :open="discarding"
      :title="t('tickets.actions.discardTitle')"
      @close="cancelDiscard"
    >
      <p>{{ t('tickets.actions.discardNote') }}</p>
      <UiSelect
        id="discard-reason"
        v-model="reason"
        :label="t('tickets.actions.discardReason')"
        :options="reasonOptions"
        :placeholder="t('tickets.actions.discardChoose')"
      />
      <template #footer>
        <UiButton
          variant="quiet"
          data-part="cancel-discard"
          @click="cancelDiscard"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          data-part="confirm-discard"
          :disabled="reason === ''"
          @click="confirmDiscard"
        >
          {{ t('tickets.actions.discardConfirm') }}
        </UiButton>
      </template>
    </UiDialog>
  </div>
</template>

<style scoped>
/* The group lends its buttons to the bar it sits in (TicketDetail): they line up with the way back and the arrows; the reason a «Derivar» is disabled wraps to a line of its own under them. */
.actions {
  display: contents;
}

.actions__escalate {
  flex: none;
}

.actions__dots {
  font-size: var(--text-lg);
  font-weight: 700;
  line-height: 1;
}

/* The menu opens under its button, against the end of the bar, as wide as its longest action. */
.actions :deep(.actions__panel) {
  inset-inline: auto 0;
  min-width: 12rem;
  padding: var(--space-1);
}

.actions__why {
  flex: 1 1 100%;
  order: 99;
  margin: 0;
  padding-inline: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
