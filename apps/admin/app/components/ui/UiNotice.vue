<script setup lang="ts">
import { computed } from 'vue';
import UiIcon from './UiIcon.vue';
import type { IconName } from './UiIcon.vue';

export type NoticeTone = 'info' | 'warning' | 'error' | 'success' | 'fact';

/**
 * A sentence the agent must read, on the ground of its tone, in a box of one shape. Each tone has its own decorative mark, so its meaning never rests on colour. An error interrupts (`alert`) and the rest
 * wait their turn (`status`); `silent` drops the role of a notice that is there from the page load, and a `role` from the caller wins. `compact` is for a narrow place (a Kanban column, a table cell), `flush`
 * for a band from edge to edge of a pane. It is not an internal note, whose paper and pin tape are for internal content only. The tone `fact` is no box at all: a grey line for a sentence that asks nothing of
 * the agent and warns of no risk.
 */
const props = defineProps<{ tone: NoticeTone; title?: string; compact?: boolean; flush?: boolean; silent?: boolean }>();

const MARKS: Record<NoticeTone, IconName> = { info: 'info', warning: 'triangle-alert', error: 'octagon-x', success: 'check', fact: 'info' };

const role = computed(() => (props.silent ? undefined : props.tone === 'error' ? 'alert' : 'status'));
</script>

<template>
  <div
    class="notice"
    :class="[`notice--${tone}`, { 'notice--compact': compact, 'notice--flush': flush, 'notice--titled': title }]"
    :role="role"
  >
    <div class="notice__main">
      <span class="notice__mark"><UiIcon
        :name="MARKS[tone]"
        :size="compact || tone === 'fact' ? 16 : 18"
      /></span>
      <div class="notice__body">
        <strong
          v-if="title"
          class="notice__title"
        >{{ title }}</strong>
        <slot />
      </div>
    </div>
    <div
      v-if="$slots.actions"
      class="notice__actions"
    >
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
.notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink);
  background: var(--notice-ground);
  border: 1px solid var(--notice-line);
  border-radius: var(--radius-sm);
}

.notice--info {
  --notice-ground: var(--color-surface-sunken);
  --notice-line: var(--color-line-strong);
}

.notice--warning {
  --notice-ground: var(--color-warning-bg);
  --notice-line: var(--color-warning-line);
}

.notice--error {
  --notice-ground: var(--color-error-bg);
  --notice-line: var(--color-error-line);
}

.notice--success {
  --notice-ground: var(--color-success-bg);
  --notice-line: var(--color-success-line);
}

/* A plain fact: the words and a small mark in the muted ink, with no ground and no edge to compete with a warning. */
.notice--fact {
  padding: 0;
  font-size: var(--text-xs);
  font-weight: 400;
  color: var(--color-ink-muted);
  background: none;
  border: 0;
  border-radius: 0;
}

.notice--fact .notice__mark {
  color: var(--color-ink-muted);
}

.notice__main {
  display: flex;
  flex: 1 1 14rem;
  align-items: flex-start;
  gap: var(--space-2);
  min-width: 0;
}

/* One line high, so the mark sits on the first line of the words however many there are. */
.notice__mark {
  display: flex;
  flex: none;
  align-items: center;
  block-size: 1lh;
  color: var(--notice-line);
}

.notice__body {
  flex: 1;
  min-width: 0;
}

/* With a title, the title carries the weight and the message reads as running text. */
.notice--titled .notice__body {
  font-weight: 400;
}

.notice__title {
  display: block;
  font-weight: 700;
}

.notice__actions {
  display: flex;
  flex: 0 1 auto; /* on a line of its own in a narrow screen, several actions wrap instead of leaving the box */
  flex-wrap: wrap;
  gap: var(--space-2);
}

.notice--compact {
  padding: var(--space-1) var(--space-2);
  font-size: var(--text-xs);
}

.notice--compact .notice__main {
  gap: var(--space-1);
}

.notice--flush {
  padding-inline: var(--space-4);
  border-width: 0 0 1px;
  border-radius: 0;
}

.notice--flush.notice--fact {
  padding-block: var(--space-2);
}
</style>
