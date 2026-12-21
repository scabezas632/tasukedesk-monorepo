<script setup lang="ts">
import { computed } from 'vue';
import type { Lookup } from '../../utils/directory';
import { UNKNOWN } from '../../utils/directory';
import { tagViews } from '../../utils/tags';
import type { TagView } from '../../utils/tags';
import TagChips from './TagChips.vue';

/**
 * The tags of a ticket of the inbox in one short run (ADR-0159 §3): the first one, then «+n» for the others. The ticket's own come before its company's, and the two kinds still read
 * apart (ADR-0091 §4): the first one is introduced by «Empresa» when it is the company's, and the names of the others, which only the title and a screen reader say, name the company's
 * as such. Nothing at all when the ticket and its company have none.
 */
const props = withDefaults(defineProps<{ tagIds?: readonly string[]; companyTagIds?: readonly string[]; lookup: Lookup }>(), { tagIds: () => [], companyTagIds: () => [] });
const { t } = useI18n();

const own = computed(() => tagViews(props.tagIds, props.lookup));
const ofCompany = computed(() => tagViews(props.companyTagIds, props.lookup));
const first = computed(() => own.value[0] ?? ofCompany.value[0]);
const isOfCompany = computed(() => own.value.length === 0);

const nameOf = (tag: TagView): string => (tag.archived ? `${tag.name ?? UNKNOWN} ${t('tags.archivedSuffix')}` : (tag.name ?? UNKNOWN));
const names = computed(() => [...own.value.map(nameOf), ...ofCompany.value.map((tag) => t('tags.company.named', { name: nameOf(tag) }))]);
const others = computed(() => names.value.slice(1));
</script>

<template>
  <div
    v-if="first !== undefined"
    class="first-tag"
    data-part="item-tags"
    :title="names.join(', ')"
  >
    <span
      v-if="isOfCompany"
      class="first-tag__word"
      data-part="tags-company"
      aria-hidden="true"
    >{{ t('tags.company.short') }}</span>
    <TagChips
      :tags="[first]"
      :label="t(isOfCompany ? 'tags.company.listLabel' : 'tags.ticket.listLabel')"
      :data-part="isOfCompany ? 'item-company-tags' : 'item-ticket-tags'"
      bare
    />
    <span
      v-if="others.length > 0"
      class="first-tag__rest"
      data-part="tags-rest"
    ><span aria-hidden="true">+{{ others.length }}</span><span class="sr-only">{{ t('tags.line.rest', { names: others.join(', ') }) }}</span></span>
  </div>
</template>

<style scoped>
.first-tag {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  max-width: 10rem; /* a long name gives way with an ellipsis, it does not push out the company beside it */
  font-size: var(--text-xs);
  white-space: nowrap;
}

.first-tag__word {
  flex: none;
}

.first-tag__rest {
  flex: none;
  font-weight: 700;
}
</style>
