<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';
import type { Priority } from '../../utils/triage';
import PriorityTape from '../tickets/PriorityTape.vue';

/**
 * One card of a board, the same for a ticket of the inbox and for an escalation (ADR-0159 §4, ADR-0161 §6): the tape with the priority and the time waited since `waitingSince`, the number (the link that opens it, its
 * hit area stretched over the card), and the subject in two lines at most, or the start of the message (`excerpt`) in the place of a subject that is not there. Whoever shows it adds a word after the number
 * (`after-number`), what ends the head (`head`), its lines (default slot; `card__line` is a quiet one cut with an ellipsis), the foot with the SLA (`card__sla`) and who has it (`card__assignee`, whose name gives
 * way to their mark), and the actions at the end of the foot (`actions`). `moving` is a card whose move waits for the API. The link is not draggable itself, so a drag that starts on it drags the card.
 */
withDefaults(
  defineProps<{
    number: string;
    to: RouteLocationRaw;
    now: number;
    priority?: Priority;
    waitingSince: string;
    subject?: string | null;
    excerpt?: string;
    selected?: boolean;
    moving?: boolean;
  }>(),
  { priority: undefined, subject: undefined, excerpt: '', selected: false, moving: false },
);
</script>

<template>
  <article
    class="card"
    :class="{ 'card--selected': selected, 'card--moving': moving }"
    :aria-busy="moving ? 'true' : undefined"
  >
    <div class="card__body">
      <p class="card__head">
        <PriorityTape
          v-if="priority !== undefined"
          class="card__tape"
          :priority="priority"
          :last-message-at="waitingSince"
          :now="now"
        />
        <NuxtLink
          class="card__number"
          data-part="number"
          draggable="false"
          :to="to"
        >{{ number }}</NuxtLink>
        <slot name="after-number" />
        <slot name="head" />
      </p>
      <p
        v-if="subject"
        class="card__subject"
        data-part="subject"
        :title="subject"
      >
        {{ subject }}
      </p>
      <p
        v-else-if="excerpt"
        class="card__subject card__subject--none"
        data-part="excerpt"
      >
        {{ excerpt }}
      </p>
      <slot />
      <div class="card__foot">
        <slot name="foot" />
        <div class="card__actions">
          <slot name="actions" />
        </div>
      </div>
    </div>
  </article>
</template>

<style scoped>
.card {
  position: relative;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.card:hover {
  border-color: var(--color-line-strong);
}

.card--selected {
  background: var(--color-selected);
  border-color: var(--color-action-text);
}

.card--moving {
  opacity: 0.6;
}

.card:has(.card__number:focus-visible) {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.card__body {
  display: grid;
  gap: 0.1875rem;
  min-width: 0;
  padding: 0.625rem var(--space-3) 0.375rem;
  font-size: var(--text-sm);
}

.card__head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  margin-bottom: 0.1875rem;
}

.card__tape {
  --tape-min: 0;

  flex: none;
}

.card__number {
  flex: none;
  font-family: var(--font-title);
  font-weight: 800;
  white-space: nowrap;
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

.card__subject {
  display: -webkit-box;
  overflow: hidden;
  font-weight: 700;
  line-height: 1.35;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.card__subject--none {
  font-weight: 400;
}

.card__body :deep(.card__line) {
  overflow: hidden;
  font-size: var(--text-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-ink-muted);
}

.card__foot {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}

.card__foot :deep(.card__sla) {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
}

.card__foot :deep(.card__sla [data-part='sla-text']) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* The card has room for the mark alone; the name is its title and what assistive technology reads. */
.card__foot :deep(.card__assignee) {
  flex: none;
  margin-inline-start: auto;
}

.card__foot :deep(.card__assignee .assignee__name) {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

/* The actions of the card («⋯» and what the board adds) stay above the link that covers the card. */
.card__actions {
  position: relative;
  z-index: 1;
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-1);
  margin-inline-end: calc(-1 * var(--space-1));
}

/* With a mouse the «⋯» is as tall as the mark beside it, so the foot is one line; a finger gets its full target. */
@media (min-width: 48rem) {
  .card__actions :deep(.btn) {
    min-block-size: 1.75rem;
    min-inline-size: 1.75rem;
  }
}

/* On a phone the buttons are a tap wide, so the clock leaves its room to the words, as it does in the row. */
@media (max-width: 47.99rem) {
  .card__foot :deep(.card__sla .icon) {
    display: none;
  }

  .card__foot :deep(.card__assignee .assignee__take),
  .card__foot :deep(.card__assignee .picker__trigger) {
    min-block-size: var(--tap);
    min-inline-size: var(--tap);
    justify-content: center;
  }
}
</style>
