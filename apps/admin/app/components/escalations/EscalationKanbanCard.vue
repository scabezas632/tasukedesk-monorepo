<script setup lang="ts">
import { computed, ref } from 'vue';
import type { EscalationSummary } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import { holderText } from '../../utils/escalations';
import type { QueueTicket } from '../../utils/escalations';
import type { EscalationMoves } from '../../utils/escalation-moves';
import { bandTone } from '../../utils/triage';
import PriorityTape from '../tickets/PriorityTape.vue';
import EscalationTicketMarks from './EscalationTicketMarks.vue';
import SlaBadge from '../sla/SlaBadge.vue';
import UiMenu from '../ui/UiMenu.vue';

/**
 * One escalation on the board (ADR-0129 §7): what its row of the table shows without the state, which the column already says. The tape leads (the priority of its first ticket and the time the escalation has waited
 * at its level), then the number (the link that opens it, its hit area stretched over the card) with «+N» for the other tickets and the SLA badge of its level clocks, the subject and the start of the message, the topic and the tags of that ticket (ADR-0155), the team
 * with its level, who holds it (ADR-0130 §6: «Asignada a …» while it is pending) and, in «Mis derivaciones» (`product`), the product. Never the e-mail or the phone of the customer (golden rule 7).
 * For the moves (ADR-0129 §5): `moving` marks a card whose move waits for the API, and its menu offers «Cambiar estado» with the board's `moves`, the same destinations a drag highlights, for the keyboard and
 * the phone. Attributes such as `draggable` and drag listeners fall through to the root; the link is not draggable itself, so a drag that starts on it drags the card.
 */
const props = withDefaults(
  defineProps<{
    item: EscalationSummary;
    tickets: Readonly<Record<string, QueueTicket | null>>;
    lookup: Lookup;
    now: number;
    to: RouteLocationRaw;
    product?: string;
    moving?: boolean;
    moves?: EscalationMoves;
  }>(),
  { product: undefined, moving: false, moves: undefined },
);
const { t } = useI18n();

const first = computed(() => (props.item.ticketIds[0] === undefined ? null : (props.tickets[props.item.ticketIds[0]] ?? null)));
const others = computed(() => Math.max(props.item.ticketIds.length - 1, 0));
const number = computed(() => first.value?.number ?? t('escalations.queue.unknownTicket'));
const tone = computed(() => (first.value === null ? 'normal' : bandTone(first.value.priority)));
const teamText = computed(() => cellText(props.item.teamId, props.lookup.teamName(props.item.teamId)));
const holder = computed(() => holderText(props.item, props.lookup, t));
const targets = computed(() => props.moves?.targets(props.item) ?? []);

/** The destinations of «Cambiar estado» show inside the menu, under their item (the way the inbox's menu does on a phone). */
const choosing = ref(false);
</script>

<template>
  <article
    class="card"
    :class="[`card--${tone}`, { 'card--moving': moving }]"
    :data-escalation-id="item.id"
    :data-state="item.state"
    :aria-busy="moving ? 'true' : undefined"
  >
    <div class="card__body">
      <p class="card__head">
        <PriorityTape
          v-if="first !== null"
          class="card__tape"
          :priority="first.priority"
          :last-message-at="item.legStartedAt"
          :now="now"
        />
        <NuxtLink
          class="card__number"
          data-part="number"
          draggable="false"
          :to="to"
        >{{ number }}</NuxtLink>
        <span
          v-if="others > 0"
          class="card__more"
          data-part="more"
        ><span aria-hidden="true">+{{ others }}</span><span class="sr-only">{{ t('escalations.queue.table.more', { n: others }, others) }}</span></span>
        <SlaBadge
          v-if="item.sla"
          class="card__sla"
          :sla="item.sla"
          :now="now"
        />
      </p>
      <p
        v-if="first?.subject || first?.excerpt"
        class="card__summary"
      >
        <span
          v-if="first?.subject"
          class="card__subject"
          data-part="subject"
        >{{ first.subject }}</span>
        <span
          class="card__excerpt"
          :class="{ 'card__excerpt--lead': !first?.subject }"
          data-part="excerpt"
        >{{ first?.excerpt }}</span>
      </p>
      <EscalationTicketMarks
        :ticket="first"
        :lookup="lookup"
      />
      <p class="card__team">
        <span
          class="card__team-name"
          data-part="team"
          :title="teamText"
        >{{ teamText }}</span>
        <span
          class="card__level"
          data-part="level"
        >{{ t('escalations.card.level', { level: item.level }) }}</span>
      </p>
      <p
        v-if="product !== undefined"
        class="card__product"
        data-part="product"
        :title="product"
      >
        {{ product }}
      </p>
      <div class="card__foot">
        <span
          class="card__holder"
          data-part="taker"
          :title="holder"
        >{{ holder }}</span>
        <div
          v-if="moves !== undefined"
          class="card__actions"
        >
          <UiMenu
            variant="icon"
            part="escalation-menu"
            haspopup="menu"
            panel-role="menu"
            panel-class="card-menu__panel"
            layer
            focus-on-open
            :label="t('escalations.kanban.menu.label', { number })"
            @update:open="choosing = false"
          >
            <template #trigger>
              <span
                class="card-menu__dots"
                aria-hidden="true"
              >⋯</span>
            </template>
            <template #default="{ close, choose }">
              <NuxtLink
                class="card-menu__item"
                role="menuitem"
                data-part="menu-open"
                :to="to"
                @click="close()"
              >
                {{ t('escalations.kanban.menu.open') }}
              </NuxtLink>
              <button
                type="button"
                class="card-menu__item"
                role="menuitem"
                data-part="menu-change-status"
                aria-haspopup="menu"
                :aria-expanded="choosing ? 'true' : 'false'"
                @click="choosing = !choosing"
              >
                <span>{{ t('escalations.kanban.menu.changeStatus') }}</span>
                <span
                  class="card-menu__chevron"
                  aria-hidden="true"
                >›</span>
              </button>
              <div
                v-if="choosing"
                class="card-menu__sub"
                role="group"
                data-part="status-menu"
                :aria-label="t('escalations.kanban.menu.changeStatusOf', { number })"
              >
                <p
                  v-if="targets.length === 0"
                  class="card-menu__note"
                  role="none"
                  data-part="move-note"
                >
                  {{ t('escalations.kanban.menu.none') }}
                </p>
                <button
                  v-for="target in targets"
                  :key="target.to"
                  type="button"
                  class="card-menu__item"
                  role="menuitem"
                  data-part="move-target"
                  :data-state="target.to"
                  :disabled="moving"
                  @click="choose(() => moves?.move(item, target.to))"
                >
                  {{ t(`escalations.state.${target.to}`) }}
                </button>
              </div>
            </template>
          </UiMenu>
        </div>
      </div>
    </div>
  </article>
</template>

<style scoped>
/* A card is narrow, so the tape rides in the head at its own size and the priority colour runs down the leading edge. */
.card {
  position: relative;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-inline-start: 4px solid var(--card-tone, var(--color-line));
  border-radius: var(--radius-md);
  overflow: hidden;
}

.card--urgent {
  --card-tone: var(--triage-urgent);
}

.card--high {
  --card-tone: var(--triage-high);
}

.card--normal {
  --card-tone: var(--triage-normal);
}

.card--low {
  --card-tone: var(--triage-low);
}

.card:hover {
  background: var(--color-surface-sunken);
}

.card--moving {
  opacity: 0.6;
}

.card:has(.card__number:focus-visible) {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.card__tape {
  --tape-min: 0;
}

.card__body {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
}

.card__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.card__number {
  font-family: var(--font-title);
  font-weight: 800;
  color: var(--color-ink);
  text-decoration: none;
}

/* The link covers the whole card, so the number is the one stop for the keyboard and the card a big target for the pointer. */
.card__number::after {
  content: '';
  position: absolute;
  inset: 0;
}

.card__number:focus-visible {
  outline: none;
}

.card__more {
  font-weight: 700;
  color: var(--color-ink-muted);
}

/* Two lines at most: the subject, then the start of the message in what is left. */
.card__summary {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.card__subject {
  font-weight: 700;
  margin-inline-end: var(--space-2);
}

.card__excerpt {
  color: var(--color-ink-muted);
}

.card__excerpt--lead {
  color: var(--color-ink);
}

.card__team {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  min-width: 0;
}

.card__team-name {
  min-width: 0;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card__level,
.card__product {
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.card__product {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.card__holder {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The menu stays above the link that covers the card. */
.card__actions {
  position: relative;
  z-index: 1;
  margin-inline-start: auto;
}

.card-menu__dots {
  font-size: var(--text-lg);
  line-height: 1;
}


:deep(.card-menu__panel) {
  display: grid;
  min-inline-size: 13rem;
  max-inline-size: calc(100vw - 2 * var(--space-2));
  padding-block: var(--space-1);
}

.card-menu__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-block-size: 2.25rem;
  padding: var(--space-1) var(--space-3);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink);
  text-align: start;
  text-decoration: none;
  background: transparent;
  border: 0;
  cursor: pointer;
}

.card-menu__item:hover:not(:disabled),
.card-menu__item:focus-visible,
.card-menu__item[aria-expanded='true'] {
  background: var(--color-surface-sunken);
}

.card-menu__item:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.card-menu__item:disabled {
  color: var(--color-ink-muted);
  cursor: progress;
}

.card-menu__chevron {
  color: var(--color-ink-muted);
  font-size: var(--text-md);
  line-height: 1;
}

.card-menu__sub {
  display: grid;
  padding-inline-start: var(--space-3);
}

.card-menu__note {
  padding: var(--space-1) var(--space-3);
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

@media (pointer: coarse) {
  .card-menu__item {
    min-block-size: var(--tap);
  }
}
</style>
