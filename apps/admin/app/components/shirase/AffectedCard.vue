<script setup lang="ts">
import { computed } from 'vue';
import type { Bulletin, BulletinLinkedProduct } from '@tasuke/sdk';
import type { BulletinTickets as LinkedTickets } from '../../composables/useBulletinTickets';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import BulletinTickets from './BulletinTickets.vue';
import CountWords from './CountWords.vue';

/**
 * ADR-0173 §4, §5: who an incident affects and the tickets linked to it. A maintenance counts nobody: its card is of its tickets alone. `folded`, where there is one column, leaves a
 * line with the numbers that opens the rest. The dialogs are of the page, which moves this card with the width of the screen.
 */
const props = defineProps<{ bulletin: Bulletin; tickets: LinkedTickets; folded?: boolean }>();
defineEmits<{ open: [dialog: 'people' | 'linked' | 'link']; reply: [product: BulletinLinkedProduct] }>();
const { t } = useI18n();

const closed = computed(() => props.bulletin.closedAt !== null);
const people = computed(() => props.bulletin.affectedCount);
const title = computed(() => t(people.value === null ? 'shirase.bulletins.linked.title' : `shirase.bulletins.affected.${closed.value ? 'titleClosed' : 'title'}`));
/** What the folded line counts, each only when there is one. */
const counted = computed(() =>
  [
    { key: 'shirase.bulletins.affected.short', count: people.value ?? 0 },
    { key: 'shirase.bulletins.linked.short', count: props.bulletin.linkedTicketCount ?? 0 },
  ]
    .filter(({ count }) => count > 0)
    .map(({ key, count }) => ({ count, text: t(key, { count: '§' }, count) })),
);
</script>

<template>
  <component
    :is="folded ? 'details' : 'section'"
    class="cfg-card affected"
    data-part="side-affected"
  >
    <summary
      v-if="folded"
      class="affected__line"
    >
      <UiIcon :name="people === null ? 'link' : 'people'" />
      <span class="affected__counted">
        <template v-if="counted.length === 0">{{ title }}</template>
        <template
          v-for="(part, index) in counted"
          :key="part.text"
        >{{ index === 0 ? '' : ', ' }}<CountWords v-bind="part" /></template>
      </span>
      <UiIcon
        name="chevron-right"
        class="affected__chevron"
      />
    </summary>
    <h2 v-else>
      {{ title }}
    </h2>
    <div class="affected__body">
      <p v-if="people">
        <CountWords
          big
          :count="people"
          :text="t('shirase.bulletins.affected.said', { count: '§' }, people)"
        />
      </p>
      <p
        v-else-if="people === 0"
        class="cfg-muted"
      >
        {{ t(`shirase.bulletins.affected.${closed ? 'nobodyClosed' : 'nobody'}`) }}
      </p>
      <p
        v-if="bulletin.canSeeAffected"
        class="affected__see"
      >
        <UiButton
          variant="quiet"
          data-part="see-affected"
          @click="$emit('open', 'people')"
        >
          {{ t('shirase.bulletins.affected.see') }}
        </UiButton>
      </p>
      <BulletinTickets
        v-if="bulletin.linkedTicketCount !== null"
        :total="bulletin.linkedTicketCount"
        :products="bulletin.linkedProducts"
        :tickets="tickets"
        @open="$emit('open', $event)"
        @reply="$emit('reply', $event)"
      />
    </div>
  </component>
</template>

<style scoped>
.affected h2 {
  margin-block-end: var(--space-2);
  font-size: var(--text-sm);
}

.affected__body {
  display: grid;
  gap: var(--space-2);
}

/* The words of the button start where the rest of the card does. */
.affected__see {
  margin-inline-start: calc(var(--space-4) * -1);
}

.affected__line {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--tap);
  cursor: pointer;
  list-style: none;
}

.affected__line::-webkit-details-marker {
  display: none;
}

.affected__counted {
  flex: 1 1 auto;
  min-width: 0;
}

.affected__chevron {
  transition: transform var(--motion-quick) var(--ease);
}

.affected[open] .affected__chevron {
  transform: rotate(90deg);
}

.affected[open] .affected__body {
  padding-block-start: var(--space-2);
}
</style>
