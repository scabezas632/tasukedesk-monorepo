<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import { formatDateTime } from '../../utils/format';
import { slaBadge } from '../../utils/sla-badge';
import { productZoneTime } from '../../utils/sla-zone';
import type { AgentTicketView, Bulletin, TicketParticipants } from '@tasuke/sdk';
import { cellText } from '../../utils/directory';
import { problemMessageKey } from '../../utils/problem';
import type { Lookup } from '../../utils/directory';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import DiscardStamp from './DiscardStamp.vue';
import TicketBulletinTag from './TicketBulletinTag.vue';
import TicketLinkMarks from './TicketLinkMarks.vue';
import { ticketLinkMarks } from '../../utils/ticket-links';
import { ticketCustomer, ticketTitle } from '../../utils/ticket-people';
import PriorityTape from './PriorityTape.vue';
import StatusSeal from './StatusSeal.vue';
import SlaBadge from '../sla/SlaBadge.vue';
import SlaPolicy from '../sla/SlaPolicy.vue';
import UiNotice from '../ui/UiNotice.vue';
import ConfigDialog from '../config/ConfigDialog.vue';
import CopyAddressField from './CopyAddressField.vue';
import { SOURCE_ICONS } from '../../utils/ticket-source';

/**
 * The top of an open ticket: the number in rounded heavy with the priority tape, the big hanko of the current status in a column of its own at the left, the subject (or the start of the first message when there is none)
 * and who it is about. The line of the number also says where the ticket came from and when it was created, in the agent's zone. The SLA badge (ADR-0058 §4) sits on that line, a target met included. The facts of the ticket (topic, team, priority, assignee, status) are given to it
 * in its default slot (`TicketFields`), across the whole width under both columns, so each is shown once and changed in place.
 * The subject can be rewritten by the owner team (`canEdit`); it is internal, the customer never sees it.
 * `participants` (ADR-0127 §1, §3): who every reply goes in copy to, as the API answered it; the «En copia» row shows them under «Contacto» (the addresses only when the API sent them, which
 * it does for the owner help desk; anyone else reads how many). No row while they are unknown or there are none.
 * ADR-0141 §4: for the owner help desk on an e-mail ticket the row also changes the copy: a button to take each person out (after a confirmation: they stop being able to write in the ticket) and
 * «Agregar a la copia». It only asks (`remove-copy`, `add-copy`): the parent makes the change at once and tells how it ended with `settleCopy` (no code: accepted; a code: the API's refusal, said by the field).
 * The row shows for such a ticket even without people, with only that action.
 */
const props = withDefaults(
  defineProps<{ ticket: AgentTicketView; lookup: Lookup; now: number; canEdit: boolean; saving: boolean; canLinkCompany?: boolean; productZone?: string | undefined; participants?: TicketParticipants | undefined; bulletin?: Bulletin | undefined }>(),
  { canLinkCompany: false, productZone: undefined, participants: undefined, bulletin: undefined },
);
const emit = defineEmits<{ 'change-subject': [subject: string | null]; 'link-company': []; 'add-copy': [addresses: string[]]; 'remove-copy': [address: string] }>();
const { t, te, locale } = useI18n();
/**
 * ADR-0102 §5.4: the clocks keep the product's calendar, so where the agent's zone reads the due moment of the badge differently, the header also says it in the
 * product's zone («09:50 en Santiago»; «09:50 UTC» for a zone that names no place), a breached one's due moment included. Display only; nothing for a met or paused clock, or
 * while the product's zone is unknown.
 */
const productTime = computed(() => {
  const badge = slaBadge(props.ticket.sla ?? undefined, props.now, { order: ['firstResponse', 'resolution'] });
  if (badge?.at === undefined || badge.tone === 'met' || badge.tone === 'paused') return undefined; // a paused clock has no `at` today: excluded here, not by that contract
  const hint = productZoneTime(badge.at, locale.value, props.productZone);
  if (hint === undefined) return undefined;
  return hint.kind === 'place' ? t('tickets.sla.productTime', { time: hint.time, place: hint.place }) : t('tickets.sla.productTimeOffset', { time: hint.time, offset: hint.offset });
});

const editing = ref(false);
const draft = ref('');
/** The code of the refusal of the last save, shown next to the field until the next try. */
const failure = ref<string>();
const field = useTemplateRef<HTMLInputElement>('field');
const opener = useTemplateRef<{ $el: HTMLElement }>('opener');

const title = computed(() => ticketTitle(props.ticket, t));
/** What the customer reads as the subject (ADR-0043): their own words, never the rewrite. Shown only when it differs from the title above. */
const customerSubject = computed(() => props.ticket.originalSubject ?? props.ticket.excerpt);
/** ADR-0147: on an internal request, the customer it is about; its contact, the agent who opened it, has a row of its own («Solicitada por»). */
const customer = computed(() => ticketCustomer(props.ticket, t));
const company = computed(() => (customer.value.companyId == null ? undefined : cellText(customer.value.companyId, props.lookup.companyName(customer.value.companyId))));
/**
 * The customer on one line: the name links to their page in the contacts directory (ADR-0057), the company after it to the page of the company, each with its history of tickets. A company
 * the directory cannot name is a dash, with no link; neither has the name of a customer whose page the agent may not open (ADR-0147 §3).
 */
const companyName = computed(() => (customer.value.companyId == null ? undefined : props.lookup.companyName(customer.value.companyId)));
const status = computed(() => props.lookup.status(props.ticket.statusId));
/** The name of the status; one the directory cannot name is a dash, like every other id of the panel. The category is the seal's title. */
const statusName = computed(() => cellText(props.ticket.statusId, status.value?.name));
const categoryText = computed(() => t(`tickets.category.${props.ticket.statusCategory}`));
/** ADR-0078 §5: the number an imported ticket had in its help desk («Zendesk #12345»), beside its own; nothing for any other ticket. */
const imported = computed(() => {
  const { importedFrom, externalNumber } = props.ticket;
  return importedFrom === undefined || externalNumber === undefined ? undefined : t('tickets.imported.label', { system: t(`tickets.imported.system.${importedFrom}`), number: externalNumber });
});
/** When the ticket was created, in the agent's zone, after where it came from: «Creado el 8 oct 2026, 10:00». */
const created = computed(() => t('tickets.detail.created', { date: formatDateTime(props.ticket.createdAt, locale.value) }));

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

/** ADR-0127 §1: the first people in copy are in sight; the rest unfold in the same list (at most 50 lines, so never a dialog). */
const COPIES_IN_SIGHT = 3;
const copiesId = useId();
const copiesOpen = ref(false);
const copies = computed(() => props.participants?.participants);
const shownCopies = computed(() => (copies.value === undefined ? [] : copiesOpen.value ? copies.value : copies.value.slice(0, COPIES_IN_SIGHT)));
const foldedCopies = computed(() => Math.max(0, (copies.value?.length ?? 0) - COPIES_IN_SIGHT));
/** ADR-0141 §4: only the owner help desk (the API sent the addresses) changes the copy, and only of an e-mail ticket. */
const canChangeCopy = computed(() => copies.value !== undefined && props.ticket.source === 'EMAIL');
const showCopyRow = computed(() => props.participants !== undefined && (props.participants.count > 0 || canChangeCopy.value));
const copyCount = computed(() => props.participants?.count ?? 0);
const addingCopy = ref(false);
const copyField = useTemplateRef<{ reset: () => void }>('copyField');
const copyFailure = ref<string>();
const removingCopy = ref<string>();
function addCopies(addresses: string[]): void {
  copyFailure.value = undefined;
  emit('add-copy', addresses);
}
function removeCopy(): void {
  const address = removingCopy.value;
  removingCopy.value = undefined;
  if (address !== undefined) emit('remove-copy', address);
}
/** Tells the row how the add ended: no code is success and closes the field; a code is the reason the API refused, said by the field while what was typed stays. */
function settleCopy(code?: string): void {
  if (code === undefined) {
    copyField.value?.reset();
    copyFailure.value = undefined;
    addingCopy.value = false;
  } else {
    copyFailure.value = problemMessageKey(code, (key) => te(key));
  }
}

defineExpose({ settle, settleCopy });
</script>

<template>
  <header class="head">
    <div class="head__main">
      <p class="head__line">
        <span
          class="head__number"
          data-part="number"
        >{{ ticket.number }}</span>
        <span
          v-if="imported !== undefined"
          class="head__imported"
          data-part="imported"
        >{{ imported }}</span>
        <span
          class="head__source"
          data-part="source"
        ><UiIcon
          :name="SOURCE_ICONS[ticket.source]"
          :size="14"
        />{{ t(`tickets.source.${ticket.source}`) }}</span>
        <time
          class="head__created"
          data-part="created"
          :datetime="ticket.createdAt"
        >{{ created }}</time>
        <PriorityTape
          class="head__tape"
          :priority="ticket.priority"
          :last-message-at="ticket.lastMessageAt"
          :now="now"
        />
        <span
          v-if="ticket.sla"
          class="head__due"
          data-part="sla-due"
        >
          <SlaBadge
            :sla="ticket.sla"
            :now="now"
            with-met
          />
          <span
            v-if="productTime"
            class="head__product-time"
            data-part="sla-product-time"
          >{{ productTime }}</span>
        </span>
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
        <UiNotice
          v-if="failure !== undefined"
          tone="error"
          data-part="subject-error"
        >
          {{ t(problemMessageKey(failure, (key) => te(key))) }}
        </UiNotice>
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
        v-if="!editing && ticket.erasedAt === undefined && !ticket.contentWithheld && customerSubject !== title"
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
      <!-- ADR-0095 section 5: the ticket this one came from, and where a moved one went. -->
      <TicketLinkMarks
        class="head__links"
        :marks="ticketLinkMarks(ticket)"
        :label="t('tickets.links.label')"
      />
      <dl class="head__contact">
        <div>
          <dt>{{ t('tickets.detail.contact') }}</dt>
          <dd class="head__who">
            <span data-part="contact"><NuxtLink
              v-if="customer.contactId !== null"
              class="head__contact-link"
              data-part="contact-link"
              :to="`/contacts/${customer.contactId}`"
              :aria-label="t('tickets.detail.openContactOf', { name: customer.displayName })"
            >{{ customer.displayName }}</NuxtLink><template v-else>{{ customer.displayName }}</template><template v-if="company !== undefined"> · <NuxtLink
              v-if="companyName !== undefined"
              class="head__contact-link"
              data-part="company-link"
              :to="`/companies/${customer.companyId}`"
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
        <div
          v-if="ticket.originCustomer"
          data-part="requested-by"
        >
          <dt>{{ t('tickets.detail.requestedBy') }}</dt>
          <dd>{{ ticket.contact.displayName }}</dd>
        </div>
        <div
          v-if="showCopyRow"
          data-part="in-copy"
        >
          <dt>{{ t('tickets.detail.inCopy') }}</dt>
          <dd v-if="copies !== undefined">
            <ul
              v-if="shownCopies.length > 0"
              :id="copiesId"
              class="head__copies"
              data-part="in-copy-list"
            >
              <li
                v-for="copy in shownCopies"
                :key="copy.address"
                data-part="in-copy-person"
              >
                <template v-if="copy.contactId !== undefined && copy.displayName !== undefined">
                  <NuxtLink
                    class="head__contact-link"
                    data-part="in-copy-contact"
                    :to="`/contacts/${copy.contactId}`"
                    :aria-label="t('tickets.detail.openContactOf', { name: copy.displayName })"
                  >{{ copy.displayName }}</NuxtLink>{{ ' ' }}<span class="head__address">{{ copy.address }}</span>
                </template>
                <template v-else>{{ copy.address }}</template>
                <UiButton
                  v-if="canChangeCopy"
                  variant="icon"
                  data-part="in-copy-remove"
                  :aria-label="t('tickets.detail.removeFromCopyOf', { address: copy.address })"
                  @click="removingCopy = copy.address"
                >
                  <UiIcon
                    name="x"
                    :size="14"
                  />
                </UiButton>
              </li>
            </ul>
            <UiButton
              v-if="foldedCopies > 0"
              variant="link"
              data-part="in-copy-toggle"
              :aria-expanded="copiesOpen ? 'true' : 'false'"
              :aria-controls="copiesId"
              @click="copiesOpen = !copiesOpen"
            >
              {{ copiesOpen ? t('tickets.detail.inCopyLess') : t('tickets.detail.inCopyMore', { count: foldedCopies }) }}
            </UiButton>
            <template v-if="canChangeCopy">
              <UiButton
                variant="link"
                data-part="in-copy-add"
                :aria-expanded="addingCopy ? 'true' : 'false'"
                @click="addingCopy = !addingCopy"
              >
                {{ t('tickets.detail.addToCopy') }}
              </UiButton>
              <CopyAddressField
                v-if="addingCopy"
                ref="copyField"
                :label="t('tickets.detail.addToCopy')"
                :error="copyFailure"
                @add="addCopies"
              />
            </template>
          </dd>
          <dd v-else>
            <span data-part="in-copy-count">{{ t('tickets.detail.inCopyCount', { count: copyCount }, copyCount) }}</span>
            <span
              class="head__copies-note"
              data-part="in-copy-hidden"
            >{{ t('tickets.detail.inCopyHidden') }}</span>
          </dd>
        </div>
      </dl>
      <TicketBulletinTag
        v-if="ticket.bulletinId"
        class="head__bulletin"
        :bulletin-id="ticket.bulletinId"
        :bulletin="bulletin"
      />
      <ConfigDialog
        :open="removingCopy !== undefined"
        :title="t('tickets.detail.removeFromCopy')"
        :submit-label="t('tickets.detail.removeFromCopy')"
        @submit="removeCopy"
        @close="removingCopy = undefined"
      >
        <p data-part="in-copy-remove-confirm">
          {{ t('tickets.detail.removeFromCopyConfirm', { address: removingCopy ?? '' }) }}
        </p>
      </ConfigDialog>
      <!-- ADR-0147 §4: it opens the inbox of this product, where the customer of an internal request has no tickets: their page has their history. -->
      <p
        v-if="!ticket.originCustomer && ticket.erasedAt === undefined && !ticket.contentWithheld"
        class="head__wide"
      >
        <NuxtLink
          class="head__history"
          data-part="customer-history"
          :to="{ path: '/inbox', query: { customer: ticket.contact.contactId } }"
        >
          {{ t('tickets.detail.customerHistory') }}
        </NuxtLink>
      </p>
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
    <div
      v-if="$slots.default"
      class="head__facts"
    >
      <slot />
    </div>
  </header>
</template>

<style scoped>
/*
 * The badge and the due moment in the product's zone are one unit of the number's line: the hour reads the badge, so when the line wraps the two move to the next row together and
 * the hour never starts a row of its own. Narrower than both, the hour goes under the badge, still beside it.
 */
.head__due {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  min-width: 0;
}

/* A clock that gives no badge leaves the unit with nothing to show: it then takes no place, nor a gap, on the line. */
.head__due:empty {
  display: none;
}

/* The due moment in the product's zone, as quiet as the policy beside it: the badge urges, this only says the hour of the calendar the clock keeps. */
.head__product-time {
  font-size: var(--text-xs);
  line-height: 1.25rem;
  color: var(--color-ink-muted);
  white-space: nowrap;
}

/* The hanko has a column of its own, as wide for every status, so the text beside it starts at one x and the seal never lies on it. The facts take the whole width under both. */
.head {
  display: grid;
  grid-template-columns: 5rem minmax(0, 1fr);
  column-gap: var(--space-3);
  align-items: start;
  padding-inline: var(--space-4);
  background: var(--color-surface);
  border-bottom: 1px solid var(--color-line);
}

.head__bulletin {
  justify-self: start;
}

.head__seal {
  grid-row: 1;
  grid-column: 1;
  margin-block: var(--space-3);
}

.head__facts {
  grid-column: 1 / -1;
  min-width: 0;
  padding-block-end: var(--space-3);
}

/* The history link ends the text with room of its own under the words, so the facts need no more between them. */
.head__main:has(~ .head__facts) {
  padding-block-end: 0;
}

.head__main {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  min-width: 0;
  padding-block: var(--space-3);
  grid-row: 1;
  grid-column: 2;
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

.head__imported {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  font-weight: 600;
  white-space: nowrap;
}

.head__source {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  white-space: nowrap;
}

/* As quiet as the source before it, and one unit: when the line wraps, the date moves whole to the next row. */
.head__created {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  white-space: nowrap;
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

.head__hint {
  flex: 1 1 100%;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

/* Type carries the hierarchy, not boxes: the contact on one row with its company and the way to change it, the history link on a row of its own, then the facts of the slot as label and value rows. */
.head__contact-link {
  color: var(--color-action-text);
  text-decoration: underline;
  text-underline-offset: 0.2em;
  overflow-wrap: anywhere;
}

.head__contact {
  margin: 0;
  font-size: var(--text-sm);
}

.head__who {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  column-gap: var(--space-3);
}

.head__wide {
  margin: 0;
}

.head__contact dt {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--color-ink-muted);
}

.head__contact dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.head__contact > div + div {
  margin-block-start: var(--space-2);
}

/* ADR-0127 §1: one person per line; a long address breaks instead of being cut, the pane is narrow. */
.head__copies {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.head__copies li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--space-1);
  overflow-wrap: anywhere;
}

.head__address {
  color: var(--color-ink-muted);
}

/* Why the count comes without names, so it does not read as missing data. */
.head__copies-note {
  display: block;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.head__history {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  white-space: nowrap;
  color: var(--color-action-text);
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.head__history:hover {
  color: var(--color-action-hover);
}

/* With a mouse the links under the subject are as tall as a compact control, not as a touch target: beside the seal the header is long, and the first message must start on the first screen. */
@media (hover: hover) and (pointer: fine) {
  .head__history,
  .head__who .btn--link {
    min-height: var(--control-height);
  }
}
</style>
