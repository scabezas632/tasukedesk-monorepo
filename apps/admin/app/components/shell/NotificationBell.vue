<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiTasu from '../ui/UiTasu.vue';
import { bounceReasonKey } from '../../utils/delivery';
import { badgeText, grewFrom } from '../../utils/notifications';
import { satisfactionRatingLabel } from '../../utils/satisfaction-rating';
import type { BellItem } from '../../utils/notifications';
import { formatDateTime } from '../../utils/format';

/**
 * The bell of the agent's personal notices (SP-17), presentational: a button with the unread count and, under it, the list. Props in, events out; the container fetches.
 * A count that grows is said once, politely, to assistive technology (`aria-live`); the first count of a page load is not news and is not said.
 */
const props = withDefaults(
  defineProps<{
    unreadCount: number | null;
    items: readonly BellItem[];
    status: 'idle' | 'pending' | 'success' | 'error';
    hasMore?: boolean;
    open?: boolean;
    /** Which edge of the button the list lines up with: the start in the rail, the end in the top bar of a phone. */
    align?: 'start' | 'end';
  }>(),
  { hasMore: false, open: undefined, align: 'start' },
);
defineEmits<{ 'update:open': [open: boolean]; select: [id: string]; 'mark-all': []; retry: []; more: [] }>();
const { t, locale } = useI18n();

const badge = computed(() => badgeText(props.unreadCount));
const label = computed(() => (props.unreadCount !== null && props.unreadCount > 0 ? t('shell.notifications.label', { count: badge.value }) : t('shell.notifications.labelNone')));
const announcement = ref('');
watch(
  () => props.unreadCount,
  (after, before) => {
    if (grewFrom(before ?? null, after)) announcement.value = t('shell.notifications.announcement', { count: after ?? 0 }, after ?? 0);
  },
);
const KNOWN = new Set([
  'TICKET_ASSIGNED',
  'CUSTOMER_MESSAGE',
  'ESCALATION_OPENED',
  'ESCALATION_INFORMATION_REQUESTED',
  'ESCALATION_RESOLVED',
  'ESCALATION_RETURNED',
  'ESCALATION_ASSIGNED',
  'ESCALATION_UNASSIGNED',
  'ESCALATION_RELEASED',
  'SLA_AT_RISK',
  'SLA_BREACHED',
  'ESCALATION_SLA_AT_RISK',
  'ESCALATION_SLA_BREACHED',
  'REPLY_BOUNCED',
  'SATISFACTION_LOW_RATING',
]);
/** The targets each SLA kind may name: the customer clocks of a ticket (ADR-0058 §5) and the level clocks of an escalation (§6). */
const SLA_CLOCKS: Readonly<Record<string, ReadonlySet<string>>> = {
  SLA_AT_RISK: new Set(['FIRST_RESPONSE', 'RESOLUTION']),
  SLA_BREACHED: new Set(['FIRST_RESPONSE', 'RESOLUTION']),
  ESCALATION_SLA_AT_RISK: new Set(['TAKE', 'RESOLVE']),
  ESCALATION_SLA_BREACHED: new Set(['TAKE', 'RESOLVE']),
};
/** An SLA notice names its target (`slaClock`) and a bounce notice its reason (`bounceCode`) when the bell knows them; otherwise the words of its kind alone. */
const textOf = (item: BellItem): string => {
  const params = { number: item.ticketNumber };
  if (item.slaClock !== undefined && SLA_CLOCKS[item.kind]?.has(item.slaClock) === true) return t(`shell.notifications.slaKind.${item.kind}.${item.slaClock}`, params);
  // ADR-0061 §7: a bounce notice says why, by its code, when the bell knows the code.
  const reason = item.kind === 'REPLY_BOUNCED' ? bounceReasonKey(item.bounceCode) : undefined;
  if (reason !== undefined) return t('shell.notifications.bouncedWith', { ...params, reason: t(reason) });
  if (item.kind === 'SATISFACTION_LOW_RATING' && item.satisfactionRating !== undefined) {
    return t('shell.notifications.lowRatingWith', { ...params, rating: satisfactionRatingLabel(item.satisfactionScale, item.satisfactionRating, t) });
  }
  return t(`shell.notifications.kind.${KNOWN.has(item.kind) ? item.kind : 'other'}`, params);
};
</script>

<template>
  <div class="bell">
    <UiMenu
      :open="open"
      :label="label"
      variant="rail"
      part="bell"
      haspopup="true"
      floating
      trigger-class="bell__trigger"
      :panel-class="['bell__panel', `bell__panel--${align}`].join(' ')"
      @update:open="$emit('update:open', $event)"
    >
      <template #trigger>
        <!-- DESIGN.md, Tasu usage: Tasu's round avatar stands beside the unread count; with nothing unread it is the plain bell. The button's name says the count. -->
        <UiTasu
          v-if="badge !== ''"
          class="bell__avatar"
          pose="avatar"
        />
        <UiIcon
          v-else
          name="bell"
        />
        <span
          v-if="badge !== ''"
          class="bell__badge"
          data-part="bell-badge"
          aria-hidden="true"
        >{{ badge }}</span>
      </template>
      <div class="bell__head">
        <!-- Once at the head of the notices, never on each one. -->
        <UiTasu
          class="bell__avatar bell__avatar--head"
          pose="avatar"
        />
        <h2 class="bell__title">
          {{ t('shell.notifications.title') }}
        </h2>
        <UiButton
          variant="link"
          data-part="mark-all"
          :disabled="!unreadCount"
          @click="$emit('mark-all')"
        >
          {{ t('shell.notifications.markAll') }}
        </UiButton>
      </div>
      <p
        v-if="status === 'error'"
        class="bell__state"
      >
        {{ t('shell.notifications.error') }}
        <UiButton
          variant="link"
          data-part="retry"
          @click="$emit('retry')"
        >
          {{ t('shell.notifications.retry') }}
        </UiButton>
      </p>
      <p
        v-else-if="status === 'pending' && items.length === 0"
        class="bell__state"
      >
        {{ t('shell.notifications.loading') }}
      </p>
      <p
        v-else-if="items.length === 0"
        class="bell__state"
      >
        {{ t('shell.notifications.empty') }}
      </p>
      <ul
        v-else
        class="bell__list"
      >
        <li
          v-for="item in items"
          :key="item.id"
        >
          <button
            type="button"
            class="bell__item"
            data-part="notification"
            :data-unread="item.read ? 'false' : 'true'"
            @click="$emit('select', item.id)"
          >
            <span
              v-if="!item.read"
              class="bell__dot"
              aria-hidden="true"
            />
            <span class="bell__body">
              <span
                class="bell__text"
                data-part="notification-text"
              >{{ textOf(item) }}</span>
              <span class="bell__meta">
                <span v-if="item.productName">{{ item.productName }} · </span>
                <time :datetime="item.createdAt">{{ formatDateTime(item.createdAt, locale) }}</time>
              </span>
            </span>
            <span
              v-if="!item.read"
              class="sr-only"
            >{{ t('shell.notifications.unread') }}</span>
          </button>
        </li>
      </ul>
      <UiButton
        v-if="hasMore && status !== 'error'"
        variant="link"
        class="bell__more"
        data-part="more"
        :busy="status === 'pending'"
        @click="$emit('more')"
      >
        {{ t('shell.notifications.more') }}
      </UiButton>
    </UiMenu>
    <p
      class="sr-only"
      role="status"
      aria-live="polite"
      data-part="bell-live"
    >
      {{ announcement }}
    </p>
  </div>
</template>

<style scoped>
.bell {
  position: relative;
}

.bell :deep(.bell__trigger) {
  position: relative;
  display: grid;
  place-items: center;
  place-content: center; /* the rail button packs its content at the start (justify-content), which left the icon's track at the left edge of the square */
  width: var(--tap);
  height: var(--tap);
  padding: 0; /* nor its inline padding, wider than this square leaves */
}

.bell__badge {
  position: absolute;
  inset-block-start: 0.25rem;
  inset-inline-end: 0.125rem;
  min-width: 1.25rem;
  padding: 0 0.25rem;
  border-radius: var(--radius-sm);
  color: var(--color-rail);
  background: var(--color-rail-ink);
  font-size: var(--text-xs);
  font-weight: 700;
  line-height: 1.25rem;
  text-align: center;
}

.bell__avatar {
  width: 1.75rem;
  height: 1.75rem;
  object-fit: cover;
  background: var(--color-surface);
  border-radius: 50%;
}

.bell__avatar--head {
  width: 2rem;
  height: 2rem;
  border: 1px solid var(--color-line);
}

.bell :deep(.bell__panel) {
  width: min(22rem, calc(100vw - 2rem));
  max-height: min(28rem, 70vh);
  overflow-y: auto;
  padding: var(--space-2);
  color: var(--color-ink);
  --color-focus: var(--color-focus-on-surface);
}

/* In the rail the list is wider than the rail, whose scrolling (`overflow-y`) clips whatever is positioned in it: the list is fixed instead, out of that clip, and opens beside the rail,
   level with the bell at its top. The rail has no transform where the bell lives in it (only the phone's drawer does, and there the bell is in the top bar). */
.bell :deep(.bell__panel--start) {
  position: fixed;
  inset-block-start: var(--space-4);
  inset-inline: calc(var(--rail-width) + var(--space-2)) auto;
  margin-top: 0;
}

.bell :deep(.bell__panel--end) {
  inset-inline: auto 0;
}

.bell__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2) var(--space-2);
  border-bottom: 1px solid var(--color-line);
}

.bell__title {
  flex: 1;
  font-family: var(--font-title);
  font-size: var(--text-sm);
  font-weight: 700;
}

.bell__state {
  padding: var(--space-3) var(--space-2);
  color: var(--color-ink-muted);
}

.bell__list {
  display: grid;
  margin: 0;
  padding: var(--space-1) 0;
  list-style: none;
}

.bell__item {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  width: 100%;
  min-height: var(--tap);
  padding: var(--space-2);
  color: inherit;
  text-align: start;
  background: transparent;
  border: 0;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.bell__item:hover {
  background: var(--color-surface-sunken);
}

.bell__item[data-unread='true'] .bell__text {
  font-weight: 700;
}

.bell__dot {
  flex: none;
  width: 0.5rem;
  height: 0.5rem;
  margin-top: 0.4rem;
  border-radius: 50%;
  background: var(--color-action-text);
}

.bell__body {
  display: grid;
  gap: 0.125rem;
  min-width: 0;
}

.bell__meta {
  color: var(--color-ink-muted);
  font-size: var(--text-xs);
}

.bell__more {
  margin: var(--space-1) var(--space-2);
}
</style>
