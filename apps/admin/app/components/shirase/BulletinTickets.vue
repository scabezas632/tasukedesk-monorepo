<script setup lang="ts">
import { computed } from 'vue';
import type { BulletinLinkedProduct } from '@tasuke/sdk';
import type { BulletinTickets } from '../../composables/useBulletinTickets';
import { linkedStatusWords, productNamesOf } from '../../utils/bulletin-tickets';
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import CountWords from './CountWords.vue';
import LinkedProducts from './LinkedProducts.vue';
import LinkedTicketRow from './LinkedTicketRow.vue';

/** ADR-0173 §5: the tickets linked to a published bulletin, in its card, and how many each product has. The page has the dialogs that open from here. */
const props = defineProps<{ total: number; products: readonly BulletinLinkedProduct[]; tickets: BulletinTickets }>();
defineEmits<{ open: [dialog: 'linked' | 'link']; reply: [product: BulletinLinkedProduct] }>();
const { t, te } = useI18n();

const member = computed(() => props.tickets.member.value);
const mayLink = computed(() => props.tickets.teamIds.value.length > 0);
const list = computed(() => props.tickets.list.state);
const items = computed(() => list.value.items);
const lookups = computed(() => props.tickets.lookups.value);
const productOf = computed(() => productNamesOf(items.value, props.tickets.products.value));
const more = computed(() => list.value.status === 'ready' && props.total > items.value.length);
</script>

<template>
  <div
    class="tickets"
    data-part="linked-tickets"
  >
    <p v-if="total > 0">
      <CountWords
        big
        :count="total"
        :text="t('shirase.bulletins.linked.count', { count: '§' }, total)"
      />
    </p>
    <p
      v-else
      class="cfg-muted"
    >
      {{ t('shirase.bulletins.linked.none') }}
    </p>
    <template v-if="member">
      <UiNotice
        v-if="list.status === 'error'"
        tone="error"
        compact
      >
        {{ t(problemMessageKey(problemCode(list.error), (key) => te(key))) }}
        <template #actions>
          <UiButton
            variant="secondary"
            @click="tickets.list.load()"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiNotice>
      <ul
        v-if="items.length > 0"
        class="tickets__list"
      >
        <LinkedTicketRow
          v-for="ticket in items"
          :key="ticket.id"
          :ticket="ticket"
          :status="linkedStatusWords(ticket, lookups, t)"
          :product="productOf(ticket.productId)"
        />
      </ul>
      <p
        v-if="mayLink || more"
        class="tickets__actions"
      >
        <UiButton
          v-if="more"
          variant="quiet"
          data-part="see-linked"
          @click="$emit('open', 'linked')"
        >
          {{ t('shirase.bulletins.linked.see', { count: total }) }}
        </UiButton>
        <UiButton
          v-if="mayLink"
          variant="secondary"
          data-part="link-tickets"
          @click="$emit('open', 'link')"
        >
          <UiIcon name="link" />{{ t('shirase.bulletins.linked.link') }}
        </UiButton>
      </p>
    </template>
    <LinkedProducts
      v-if="products.length > 0"
      class="tickets__products"
      :rows="products"
      :answered-by="tickets.answeredBy"
      @reply="$emit('reply', $event)"
    />
  </div>
</template>

<style scoped>
.tickets {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.tickets__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.tickets__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.tickets__products {
  padding-block-start: var(--space-2);
  border-block-start: 1px solid var(--color-line);
}

/* The words of the quiet button start where the rest of the card does. */
.tickets__actions > [data-part='see-linked'] {
  margin-inline-start: calc(var(--space-4) * -1);
}
</style>
