<script setup lang="ts">
import { computed } from 'vue';
import type { Bulletin, BulletinLinkedProduct } from '@tasuke/sdk';
import type { BulletinTickets } from '../../composables/useBulletinTickets';
import { elapsedWords } from '../../utils/bulletins';
import { dayAfter, dayOf } from '../../utils/date-range';
import { displayTimeZone, formatDateTime } from '../../utils/format';
import { momentOn, unseenUntil } from '../../utils/maintenance';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import LinkedProducts from './LinkedProducts.vue';

/**
 * ADR-0173 §5: what is left once a bulletin is closed. Its customers were told first; its linked tickets stay as they were, and those still open are answered from here, a reply for
 * each product, by who is in its help desk.
 */
const props = defineProps<{ open: boolean; bulletin: Bulletin; answeredBy: BulletinTickets['answeredBy']; now: number }>();
defineEmits<{ reply: [product: BulletinLinkedProduct]; close: [] }>();
const { t, locale } = useI18n();

const DAY = 24 * 60 * 60 * 1000;
/** Its customers read a closed one for a day more. */
function until(closedAt: string): string {
  const last = Date.parse(closedAt) + DAY;
  const iso = new Date(last).toISOString();
  const zone = displayTimeZone();
  return dayOf(last, zone) === dayAfter(dayOf(props.now, zone))
    ? t('shirase.bulletins.closed.tomorrow', { time: formatDateTime(iso, locale.value).slice(-5) })
    : momentOn(iso, { t, locale: locale.value, now: props.now });
}
/** What is read of it from now on: nothing when no widget nor public page shows it, or when it was closed before the day it would have been seen. */
function seenWords(closedAt: string): string {
  const { kind, widgets, statusPages } = props.bulletin;
  const inWidgets = widgets.some((widget) => widget.componentIds.length > 0);
  const onPage = statusPages.some((page) => page.shown);
  if (!inWidgets && !onPage) return t('shirase.bulletins.publish.nobody');
  if (unseenUntil(props.bulletin, props.now) !== undefined) return t('shirase.bulletins.detail.neverSeen');
  return [inWidgets && t(`shirase.bulletins.closed.seen.${kind}`, { until: until(closedAt) }), onPage && t('shirase.bulletins.closed.onPage')].filter(Boolean).join(' ');
}
const said = computed(() => {
  const { startedAt, closedAt } = props.bulletin;
  if (closedAt === null) return '';
  const lasted = startedAt === null ? '' : t('shirase.bulletins.closed.lasted', { duration: elapsedWords(Date.parse(closedAt) - Date.parse(startedAt)) });
  return [lasted, seenWords(closedAt)].filter(Boolean).join(' ');
});

const rows = computed(() => props.bulletin.linkedProducts.filter((product) => product.openCount > 0));
const left = computed(() => rows.value.reduce((total, { openCount }) => total + openCount, 0));
const note = computed(() => {
  const stays = t('shirase.bulletins.closed.note', left.value);
  return left.value > 1 && rows.value.some(({ productId }) => props.answeredBy(productId) === 'agent') ? `${stays} ${t('shirase.bulletins.closed.together')}` : stays;
});
</script>

<template>
  <UiDialog
    :open="open"
    done
    :title="t(`shirase.bulletins.closed.title.${bulletin.kind}`)"
    @close="$emit('close')"
  >
    <div
      v-if="open"
      class="closed"
      data-part="closed-step"
    >
      <p
        v-if="said"
        class="cfg-muted"
      >
        {{ said }}
      </p>
      <section
        v-if="left > 0"
        class="closed__left"
      >
        <h3>{{ t('shirase.bulletins.closed.left', { count: left }, left) }}</h3>
        <p class="cfg-muted closed__note">
          {{ note }}
        </p>
        <LinkedProducts
          class="closed__rows"
          left
          :rows="rows"
          :answered-by="answeredBy"
          @reply="$emit('reply', $event)"
        />
      </section>
    </div>
    <template #footer>
      <UiButton
        data-part="closed-done"
        @click="$emit('close')"
      >
        {{ t('shirase.bulletins.closed.done') }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.closed {
  display: grid;
  gap: var(--space-4);
}

.closed__left {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-4);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.closed__left h3 {
  font-size: var(--text-md);
}

.closed__note {
  font-size: var(--text-sm);
}

.closed__rows {
  padding-block-start: var(--space-2);
  border-block-start: 1px solid var(--color-line);
}
</style>
