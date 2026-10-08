<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue';
import type { AgentMe } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { swipeDirection } from '../../utils/swipe';
import type { Point } from '../../utils/swipe';
import { capabilitiesOf, assignTargets as targetsOf } from '../../utils/ticket-capabilities';
import { createTicketDetailStore } from '../../utils/ticket-detail-store';
import { pushToast } from '../../utils/toasts';
import { transitionsFrom } from '../../utils/transitions';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiState from '../ui/UiState.vue';
import NoteComposer from './NoteComposer.vue';
import TicketActions from './TicketActions.vue';
import TicketHeader from './TicketHeader.vue';
import TicketMessages from './TicketMessages.vue';

/**
 * The open ticket: header with its band, the actions, the conversation and the internal note composer. It owns no rule: what is offered comes from `capabilitiesOf` and the workflow
 * of the ticket, what happens comes from the store, and the API decides. Swipes and the previous and next buttons ask the page for the neighbouring ticket.
 */
const props = defineProps<{ ticketId: string; me: AgentMe; lookup: Lookup; now: number; canGoPrevious: boolean; canGoNext: boolean; showBack: boolean }>();
const emit = defineEmits<{ changed: []; navigate: [direction: 'next' | 'previous']; back: [] }>();
const { t, te } = useI18n();
const api = useApi();

const store = createTicketDetailStore({
  api: <T>(url: string, options?: { method?: string; body?: unknown }) => api<T>(url, options as never) as Promise<T>,
  cache: useTicketCache(),
  notify: (notice) =>
    pushToast(notice.kind === 'success' ? { kind: 'success', message: t(notice.key, notice.params ?? {}) } : { kind: 'error', message: t(problemMessageKey(notice.code, (key) => te(key))) }),
  onChanged: () => emit('changed'),
});
watch(() => props.ticketId, (id) => void store.open(id), { immediate: true });

const ticket = computed(() => store.state.ticket);
const capabilities = computed(() => (ticket.value === undefined ? undefined : capabilitiesOf(props.me, ticket.value)));
const moves = computed(() => (ticket.value === undefined ? [] : transitionsFrom(store.state.workflow, ticket.value.statusId, props.lookup)));
const targets = computed(() => (ticket.value === undefined ? [] : targetsOf(props.me, ticket.value, props.lookup)));

const composer = useTemplateRef<{ clear: () => void }>('composer');
async function addNote(body: string): Promise<void> {
  if (await store.addNote(body)) composer.value?.clear();
}

const splitting = ref<string>();
const confirmingSplit = ref(false);
async function confirmSplit(): Promise<void> {
  const id = splitting.value;
  confirmingSplit.value = false;
  if (id !== undefined) await store.split(id);
  splitting.value = undefined;
}
const askSplit = (messageId: string): void => {
  splitting.value = messageId;
  confirmingSplit.value = true;
};

let swipeStart: Point | undefined;
const onTouchStart = (event: TouchEvent): void => {
  const touch = event.touches[0];
  swipeStart = touch === undefined || event.touches.length > 1 ? undefined : { x: touch.clientX, y: touch.clientY };
};
const onTouchEnd = (event: TouchEvent): void => {
  const touch = event.changedTouches[0];
  const start = swipeStart;
  swipeStart = undefined;
  if (start === undefined || touch === undefined) return;
  const direction = swipeDirection(start, { x: touch.clientX, y: touch.clientY });
  if (direction === 'next' && props.canGoNext) emit('navigate', 'next');
  if (direction === 'previous' && props.canGoPrevious) emit('navigate', 'previous');
};
</script>

<template>
  <section
    class="detail"
    :aria-label="t('tickets.detail.label')"
    @touchstart.passive="onTouchStart"
    @touchend.passive="onTouchEnd"
  >
    <nav
      class="detail__bar"
      :aria-label="t('tickets.detail.navigation')"
    >
      <UiButton
        v-if="showBack"
        variant="quiet"
        data-part="back"
        @click="emit('back')"
      >
        <UiIcon
          name="arrow-left"
          :size="18"
        />
        {{ t('tickets.detail.back') }}
      </UiButton>
      <span class="detail__spacer" />
      <UiButton
        variant="quiet"
        data-part="previous"
        :disabled="!canGoPrevious"
        :aria-label="t('tickets.detail.previous')"
        @click="emit('navigate', 'previous')"
      >
        <UiIcon
          name="chevron-up"
          :size="18"
        />
      </UiButton>
      <UiButton
        variant="quiet"
        data-part="next"
        :disabled="!canGoNext"
        :aria-label="t('tickets.detail.next')"
        @click="emit('navigate', 'next')"
      >
        <UiIcon
          name="chevron-down"
          :size="18"
        />
      </UiButton>
    </nav>

    <UiState
      v-if="store.state.status === 'loading' || store.state.status === 'idle'"
      kind="loading"
      :title="t('tickets.detail.loading')"
    />
    <UiState
      v-else-if="store.state.status === 'error'"
      kind="error"
      :code="problemCode(store.state.error)"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          @click="store.open(ticketId)"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <template v-else-if="ticket && capabilities">
      <TicketHeader
        :ticket="ticket"
        :lookup="lookup"
        :now="now"
        :can-edit="capabilities.edit"
        :saving="store.state.busy"
        @change-subject="store.changeSubject"
      />
      <TicketActions
        :ticket="ticket"
        :now="now"
        :capabilities="capabilities"
        :moves="moves"
        :blocked="store.state.blocked"
        :assign-targets="targets"
        :busy="store.state.busy"
        @change-priority="store.changePriority"
        @assign="store.assign"
        @transition="(statusId) => store.transition(statusId, moves.find((move) => move.statusId === statusId)?.name ?? '')"
        @discard="store.discard"
        @restore="store.restore"
      />
      <UiState
        v-if="store.state.workflowError"
        kind="error"
        :code="problemCode(store.state.workflowError)"
      />
      <div class="detail__body">
        <TicketMessages
          :messages="ticket.messages"
          :contact-name="ticket.contact.displayName"
          :lookup="lookup"
          :can-split="capabilities.split"
          :splitting="store.state.busy ? splitting : undefined"
          @split="askSplit"
        />
        <NoteComposer
          v-if="capabilities.note"
          ref="composer"
          :busy="store.state.busy"
          @submit="addNote"
        />
      </div>
      <UiDialog
        :open="confirmingSplit"
        :title="t('tickets.message.splitTitle')"
        @close="confirmingSplit = false"
      >
        <p>{{ t('tickets.message.splitText') }}</p>
        <template #footer>
          <UiButton
            variant="quiet"
            @click="confirmingSplit = false"
          >
            {{ t('common.cancel') }}
          </UiButton>
          <UiButton
            data-part="confirm-split"
            @click="confirmSplit"
          >
            {{ t('tickets.message.splitConfirm') }}
          </UiButton>
        </template>
      </UiDialog>
    </template>
  </section>
</template>

<style scoped>
.detail {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 100%;
  background: var(--color-surface);
}

.detail__bar {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  background: var(--color-surface-sunken);
  border-bottom: 1px solid var(--color-line);
}

.detail__spacer {
  flex: 1;
}

.detail__body {
  display: grid;
  gap: var(--space-4);
  padding: var(--space-4);
}

.detail :deep(.state) {
  margin: var(--space-4);
}
</style>
