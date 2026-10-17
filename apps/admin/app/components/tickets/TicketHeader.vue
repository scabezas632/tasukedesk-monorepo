<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue';
import type { AgentTicketView } from '@tasuke/sdk';
import { cellText } from '../../utils/directory';
import { problemMessageKey } from '../../utils/problem';
import type { Lookup } from '../../utils/directory';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import DiscardStamp from './DiscardStamp.vue';
import PriorityTape from './PriorityTape.vue';
import StatusSeal from './StatusSeal.vue';
import SlaBadge from '../sla/SlaBadge.vue';
import SlaPolicy from '../sla/SlaPolicy.vue';

/**
 * The top of an open ticket: the number in rounded heavy with the priority tape, the big hanko of the current status at the top right, the subject (or the start of the first message when there is none)
 * and who and what it is about. The SLA badge (ADR-0058 §4) sits on the line of the number, a target met included.
 * The subject can be rewritten by the owner team; it is internal, the customer never sees it.
 */
/** `canEdit` is the subject (the owner team's); `canTriage` the topic and the priority, which every agent of the product changes (ADR-0062). */
const props = withDefaults(defineProps<{ ticket: AgentTicketView; lookup: Lookup; now: number; canEdit: boolean; canTriage: boolean; saving: boolean; canLinkCompany?: boolean }>(), { canLinkCompany: false });
const emit = defineEmits<{ 'change-subject': [subject: string | null]; 'link-company': []; 'change-topic': [] }>();
const { t, te } = useI18n();

const editing = ref(false);
const draft = ref('');
/** The code of the refusal of the last save, shown next to the field until the next try. */
const failure = ref<string>();
const field = useTemplateRef<HTMLInputElement>('field');
const opener = useTemplateRef<{ $el: HTMLElement }>('opener');

const title = computed(() => props.ticket.subject ?? props.ticket.excerpt);
/** What the customer reads as the subject (ADR-0043): their own words, never the rewrite. Shown only when it differs from the title above. */
const customerSubject = computed(() => props.ticket.originalSubject ?? props.ticket.excerpt);
const company = computed(() => (props.ticket.contact.companyId == null ? undefined : cellText(props.ticket.contact.companyId, props.lookup.companyName(props.ticket.contact.companyId))));
/**
 * The customer on one line: the name links to their page in the contacts directory (ADR-0057), the company after it to the page of the company, each with its history of tickets. A company
 * the directory cannot name is a dash, with no link.
 */
const companyName = computed(() => (props.ticket.contact.companyId == null ? undefined : props.lookup.companyName(props.ticket.contact.companyId)));
const status = computed(() => props.lookup.status(props.ticket.statusId));
/** ADR-0042: the whole path of the topic («Aplicación Mobile › Problema de Login»). */
const topic = computed(() => cellText(props.ticket.topicId, props.lookup.topicPath(props.ticket.topicId)?.join(t('common.pathSeparator')), t('inbox.row.noTopic')));
const team = computed(() => cellText(props.ticket.ownerTeamId, props.lookup.teamName(props.ticket.ownerTeamId)));
const assignee = computed(() => cellText(props.ticket.assigneeId, props.lookup.agentName(props.ticket.assigneeId), t('inbox.row.unassigned')));
/** The name of the status; one the directory cannot name is a dash, like every other id of the panel. The category is the seal's title. */
const statusName = computed(() => cellText(props.ticket.statusId, status.value?.name));
const priority = computed(() => t(`tickets.priority.${props.ticket.priority}`));
const categoryText = computed(() => t(`tickets.category.${props.ticket.statusCategory}`));

async function edit(): Promise<void> {
  draft.value = props.ticket.subject ?? '';
  editing.value = true;
  await nextTick();
  field.value?.focus();
  field.value?.select();
}

async function close(): Promise<void> {
  editing.value = false;
  failure.value = undefined;
  await nextTick();
  opener.value?.$el.focus();
}

function save(): void {
  if (props.saving) return;
  const next = draft.value.trim() === '' ? null : draft.value.trim();
  if (next === props.ticket.subject) return void close();
  failure.value = undefined;
  emit('change-subject', next); // the editor closes with the result (`settle`), so a refusal does not lose the draft
}

/** Tells the editor how the save ended: no code is success and closes it; a code is the reason the API refused, shown while the draft stays. */
function settle(code?: string): void {
  if (code === undefined) void close();
  else failure.value = code;
}

defineExpose({ settle });
</script>

<template>
  <header class="head">
    <div class="head__main">
      <p class="head__line">
        <span
          class="head__number"
          data-part="number"
        >{{ ticket.number }}</span>
        <PriorityTape
          class="head__tape"
          :priority="ticket.priority"
          :last-message-at="ticket.lastMessageAt"
          :now="now"
        />
        <SlaBadge
          v-if="ticket.sla"
          :sla="ticket.sla"
          :now="now"
          with-met
        />
        <SlaPolicy
          v-if="ticket.sla"
          :sla="ticket.sla"
        />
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
          v-if="failure !== undefined"
          class="head__error"
          role="alert"
          data-part="subject-error"
        >
          {{ t(problemMessageKey(failure, (key) => te(key))) }}
        </p>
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
        <UiButton
          v-if="canEdit"
          ref="opener"
          variant="icon"
          data-part="edit-subject"
          :aria-label="t('tickets.detail.editSubject')"
          @click="edit"
        >
          <UiIcon
            name="edit"
            :size="16"
          />
        </UiButton>
      </h2>
      <p
        v-if="!editing && customerSubject !== title"
        class="head__customer-subject"
        data-part="customer-subject"
      >
        <span class="head__customer-label">{{ t('tickets.detail.customerSubject') }}</span>
        {{ customerSubject }}
      </p>
      <DiscardStamp
        v-if="ticket.discard"
        class="head__stamp"
        :reason="ticket.discard.reason"
        :discarded-at="ticket.discard.discardedAt"
        :now="now"
      />
      <dl class="head__contact">
        <div>
          <dt>{{ t('tickets.detail.contact') }}</dt>
          <dd class="head__who">
            <span data-part="contact"><NuxtLink
              class="head__contact-link"
              data-part="contact-link"
              :to="`/contacts/${ticket.contact.contactId}`"
              :aria-label="t('tickets.detail.openContactOf', { name: ticket.contact.displayName })"
            >{{ ticket.contact.displayName }}</NuxtLink><template v-if="company !== undefined"> · <NuxtLink
              v-if="companyName !== undefined"
              class="head__contact-link"
              data-part="company-link"
              :to="`/companies/${ticket.contact.companyId}`"
              :aria-label="t('tickets.detail.openCompanyOf', { name: companyName })"
            >{{ companyName }}</NuxtLink><template v-else>{{ company }}</template></template></span>
            <UiButton
              v-if="canLinkCompany"
              variant="link"
              data-part="link-company"
              :aria-label="t(ticket.contact.companyId == null ? 'tickets.detail.linkCompanyOf' : 'tickets.detail.changeCompanyOf', { name: ticket.contact.displayName })"
              @click="emit('link-company')"
            >
              {{ t(ticket.contact.companyId == null ? 'tickets.detail.linkCompany' : 'tickets.detail.changeCompany') }}
            </UiButton>
          </dd>
        </div>
      </dl>
      <p class="head__wide">
        <NuxtLink
          class="head__history"
          data-part="customer-history"
          :to="{ path: '/inbox', query: { customer: ticket.contact.contactId } }"
        >
          {{ t('tickets.detail.customerHistory') }}
        </NuxtLink>
      </p>
      <dl class="head__grid">
        <div>
          <dt>{{ t('tickets.detail.topic') }}</dt>
          <dd class="head__topic">
            <span data-part="topic">{{ topic }}</span>
            <UiButton
              v-if="canTriage"
              variant="link"
              data-part="change-topic"
              :aria-label="t('tickets.topic.changeOf')"
              @click="emit('change-topic')"
            >
              {{ t('tickets.topic.change') }}
            </UiButton>
          </dd>
        </div>
        <div>
          <dt>{{ t('tickets.detail.team') }}</dt>
          <dd data-part="team">{{ team }}</dd>
        </div>
        <div>
          <dt>{{ t('tickets.detail.assignee') }}</dt>
          <dd data-part="assignee">{{ assignee }}</dd>
        </div>
        <div v-if="!canTriage">
          <dt>{{ t('tickets.detail.priority') }}</dt>
          <dd data-part="priority">{{ priority }}</dd>
        </div>
      </dl>
    </div>
    <StatusSeal
      class="head__seal"
      :category="ticket.statusCategory"
      :name="statusName"
      :title="categoryText"
      size="large"
      word="below"
      show-category
    />
  </header>
</template>

<style scoped>
.head {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding-inline-end: var(--space-4);
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

.head__seal {
  flex: none;
  margin-block-start: var(--space-3);
  max-width: 6.5rem;
}

.head__main {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3) 0 var(--space-3) var(--space-4);
  flex: 1;
}

.head__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-3);
}

.head__number {
  font-family: var(--font-title);
  font-size: var(--text-xl);
  font-weight: 800;
  line-height: 1.1;
}

.head__tape {
  --tape-size: 0.8125rem;
}

.head__title {
  font-size: var(--text-lg);
  overflow-wrap: anywhere;
}

/* ADR-0043: the customer's own words, quieter than the working subject above. */
.head__customer-subject {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}

.head__customer-label {
  font-weight: 600;
  color: var(--color-ink);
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

/* A refusal: the hatch and words, never color alone (tokens.css). */
.head__error {
  margin: 0;
  padding: var(--space-1) var(--space-2);
  background: var(--blocked-bg) var(--hatch);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  color: var(--color-ink);
  font-weight: 600;
}

.head__hint {
  flex: 1 1 100%;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

/* Type carries the hierarchy, not boxes: the contact on one row with its company and the way to change it, the history link on a row of its own, then the facts in two columns (the priority only for who cannot change it: the select below says it to who can). */
.head__contact-link {
  color: var(--color-action);
  text-decoration: underline;
  text-underline-offset: 0.2em;
  overflow-wrap: anywhere;
}

.head__contact,
.head__grid {
  margin: 0;
  font-size: var(--text-sm);
}

.head__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2) var(--space-4);
}

.head__who {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  column-gap: var(--space-3);
}

/* The path of the topic stays level with the facts beside it; the way to change it goes underneath, so its touch target never pushes the path down. */
.head__topic {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.head__wide {
  margin: 0;
}

.head__contact dt,
.head__grid dt {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--color-ink-muted);
}

.head__contact dd,
.head__grid dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.head__history {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  white-space: nowrap;
  color: var(--color-action);
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.head__history:hover {
  color: var(--color-action-hover);
}
</style>
