<script setup lang="ts">
import { useId } from 'vue';
import type { BulletinLinkedProduct } from '@tasuke/sdk';
import type { BulletinTickets } from '../../composables/useBulletinTickets';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';

/**
 * ADR-0173 §5: the linked tickets of a bulletin by product, since a common reply goes out for each one, from its help desk: who is in it answers its open ones from here. `left`, in the
 * step after closing it, counts only those.
 */
defineProps<{ rows: readonly BulletinLinkedProduct[]; answeredBy: BulletinTickets['answeredBy']; left?: boolean }>();
defineEmits<{ reply: [product: BulletinLinkedProduct] }>();
const { t } = useI18n();
const id = useId();
</script>

<template>
  <ul class="products">
    <li
      v-for="row in rows"
      :key="row.productId"
      class="products__row"
      data-part="linked-product"
    >
      <span class="products__words">
        <span
          :id="`${id}-${row.productId}`"
          :class="{ 'cfg-strong': !left }"
        >{{ left ? t('shirase.bulletins.linked.products.left', { name: row.productName, count: row.openCount }, row.openCount) : t('shirase.bulletins.linked.products.row', { name: row.productName, count: row.count }) }}</span>
        <span
          v-if="!left && row.openCount > 0 && row.openCount < row.count"
          class="products__note"
        >{{ t('shirase.bulletins.linked.products.open', { count: row.openCount }, row.openCount) }}</span>
      </span>
      <span
        v-if="row.openCount === 0"
        class="products__note"
      >{{ t('shirase.bulletins.linked.products.noneOpen') }}</span>
      <UiButton
        v-else-if="answeredBy(row.productId) === 'agent'"
        variant="secondary"
        data-part="reply-linked"
        :aria-describedby="`${id}-${row.productId}`"
        @click="$emit('reply', row)"
      >
        <UiIcon
          v-if="!left"
          name="send"
        />{{ t('shirase.bulletins.linked.products.reply', { count: row.openCount }, row.openCount) }}
      </UiButton>
      <span
        v-else-if="answeredBy(row.productId) === 'team'"
        class="products__note"
      >{{ t('shirase.bulletins.linked.products.team', row.openCount) }}</span>
    </li>
  </ul>
</template>

<style scoped>
.products {
  display: grid;
  gap: var(--space-3); /* more than within a row: on a narrow screen its action goes under its name */
  margin: 0;
  padding: 0;
  list-style: none;
}

.products__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1) var(--space-3);
  min-height: var(--tap);
  overflow-wrap: anywhere;
}

.products__words {
  display: grid;
  min-width: 0;
}

.products__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
