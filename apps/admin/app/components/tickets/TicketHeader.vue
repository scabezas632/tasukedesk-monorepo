<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import type { AgentTicketView } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import DiscardStamp from './DiscardStamp.vue';
import TriageBand from './TriageBand.vue';

/**
 * The top of an open ticket: the triage band as its leading edge, the number, the subject (or the start of the first message when there is none) and who and what it is about.
 * The subject can be rewritten by the owner team; it is internal, the customer never sees it.
 */
const props = defineProps<{ ticket: AgentTicketView; lookup: Lookup; now: number; canEdit: boolean; saving: boolean }>();
const emit = defineEmits<{ 'change-subject': [subject: string | null] }>();
const { t } = useI18n();

const editing = ref(false);
const draft = ref('');
const field = useTemplateRef<HTMLInputElement>('field');
const opener = useTemplateRef<HTMLButtonElement>('opener');

const title = computed(() => props.ticket.subject ?? props.ticket.excerpt);
const company = computed(() => props.lookup.companyName(props.ticket.contact.companyId));
const contact = computed(() => (company.value === undefined ? props.ticket.contact.displayName : `${props.ticket.contact.displayName} · ${company.value}`));
const status = computed(() => props.lookup.status(props.ticket.statusId));
const assignee = computed(() => props.lookup.agent(props.ticket.assigneeId));
/** The status and, when it says something more, its category ("Nuevo" in the category "Nuevo" is said once). */
const statusText = computed(() => {
  const name = status.value?.name ?? '—';
  const category = t(`tickets.category.${props.ticket.statusCategory}`);
  return name === category ? name : `${name} · ${category}`;
});

async function edit(): Promise<void> {
  draft.value = props.ticket.subject ?? '';
  editing.value = true;
  await nextTick();
  field.value?.focus();
  field.value?.select();
}

async function close(): Promise<void> {
  editing.value = false;
  await nextTick();
  opener.value?.focus();
}

function save(): void {
  const next = draft.value.trim() === '' ? null : draft.value.trim();
  if (next !== props.ticket.subject) emit('change-subject', next);
  void close();
}
</script>

<template>
  <header class="head">
    <TriageBand
      class="head__band"
      :priority="ticket.priority"
      :last-message-at="ticket.lastMessageAt"
      :now="now"
    />
    <div class="head__main">
      <p class="head__line">
        <span
          class="head__number"
          data-part="number"
        >{{ ticket.number }}</span>
        <span
          class="head__status"
          data-part="status"
        >{{ statusText }}</span>
      </p>
      <form
        v-if="editing"
        class="head__form"
        @submit.prevent="save"
      >
        <label
          class="sr-only"
          for="ticket-subject"
        >{{ t('tickets.detail.subject') }}</label>
        <input
          id="ticket-subject"
          ref="field"
          v-model="draft"
          class="head__input"
          type="text"
          maxlength="200"
          autocomplete="off"
          aria-describedby="ticket-subject-hint"
          @keydown.esc.stop.prevent="close"
        >
        <UiButton
          type="submit"
          :busy="saving"
        >
          {{ t('tickets.detail.saveSubject') }}
        </UiButton>
        <UiButton
          variant="quiet"
          data-part="cancel-subject"
          @click="close"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <p
          id="ticket-subject-hint"
          class="head__hint"
        >
          {{ t('tickets.detail.subjectHint') }}
        </p>
      </form>
      <h2
        v-else
        class="head__title"
      >
        {{ title }}
        <button
          v-if="canEdit"
          ref="opener"
          class="head__edit"
          type="button"
          data-part="edit-subject"
          :aria-label="t('tickets.detail.editSubject')"
          @click="edit"
        >
          <UiIcon
            name="edit"
            :size="16"
          />
        </button>
      </h2>
      <DiscardStamp
        v-if="ticket.discard"
        class="head__stamp"
        :reason="ticket.discard.reason"
        :discarded-at="ticket.discard.discardedAt"
        :now="now"
      />
      <dl class="head__facts">
        <div>
          <dt>{{ t('tickets.detail.contact') }}</dt>
          <dd data-part="contact">{{ contact }}</dd>
        </div>
        <div>
          <dt>{{ t('tickets.detail.topic') }}</dt>
          <dd data-part="topic">{{ lookup.topicName(ticket.topicId) ?? t('inbox.row.noTopic') }}</dd>
        </div>
        <div>
          <dt>{{ t('tickets.detail.team') }}</dt>
          <dd data-part="team">{{ lookup.teamName(ticket.ownerTeamId) ?? '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('tickets.detail.assignee') }}</dt>
          <dd data-part="assignee">{{ assignee === undefined ? t('inbox.row.unassigned') : assignee.displayName }}</dd>
        </div>
      </dl>
    </div>
  </header>
</template>

<style scoped>
.head {
  display: flex;
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

.head__band {
  flex: none;
  align-self: stretch;
  min-height: 6rem;
}

.head__main {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3) var(--space-4);
  flex: 1;
}

.head__line {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
}

.head__number {
  font-weight: 700;
}

.head__status {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.head__title {
  font-size: var(--text-md);
  overflow-wrap: anywhere;
}

.head__edit {
  display: inline-grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  vertical-align: middle;
  color: var(--color-action);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.head__form {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.head__input {
  flex: 1 1 14rem;
  min-width: 0;
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.head__hint {
  flex: 1 1 100%;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.head__facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  gap: var(--space-2) var(--space-4);
  margin: 0;
  font-size: var(--text-sm);
}

.head__facts dt {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--color-ink-muted);
}

.head__facts dd {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
