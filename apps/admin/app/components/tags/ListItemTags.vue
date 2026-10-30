<script setup lang="ts">
import { computed } from 'vue';
import type { Lookup } from '../../utils/directory';
import { tagViews } from '../../utils/tags';
import TagChips from './TagChips.vue';

/**
 * The tags of one ticket of a list (ADR-0091 §4): its own tags, then, apart and introduced by the word «Empresa», the tags its company has in the product. Two lists, each named for what it
 * holds, so the two kinds read apart without colour. Nothing at all when the ticket and its company have none.
 */
// A row of an API before tags (or a list that does not carry them) reads as none.
const props = withDefaults(defineProps<{ tagIds?: readonly string[]; companyTagIds?: readonly string[]; lookup: Lookup }>(), { tagIds: () => [], companyTagIds: () => [] });
const { t } = useI18n();

const ticketTags = computed(() => tagViews(props.tagIds, props.lookup));
const companyTags = computed(() => tagViews(props.companyTagIds, props.lookup));
</script>

<template>
  <div
    v-if="ticketTags.length > 0 || companyTags.length > 0"
    class="item-tags"
    data-part="item-tags"
  >
    <TagChips
      :tags="ticketTags"
      :label="t('tags.ticket.listLabel')"
      compact
      data-part="item-ticket-tags"
    />
    <div
      v-if="companyTags.length > 0"
      class="item-tags__company"
      data-part="item-company-tags"
    >
      <span
        class="item-tags__word"
        aria-hidden="true"
      >{{ t('tags.company.short') }}</span>
      <TagChips
        :tags="companyTags"
        :label="t('tags.company.listLabel')"
        compact
      />
    </div>
  </div>
</template>

<style scoped>
.item-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  min-width: 0;
  margin-block-start: var(--space-1);
}

.item-tags__company {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}

.item-tags__word {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}
</style>
