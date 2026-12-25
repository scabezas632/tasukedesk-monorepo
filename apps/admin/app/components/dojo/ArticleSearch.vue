<script setup lang="ts">
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';

/** The search of the articles, by title or by who is in charge: in the row of the title at a desk, under what there is to do on a phone. The paths search their titles with it too (`label`, `placeholder`). */
const query = defineModel<string>({ required: true });
defineProps<{ label?: string; placeholder?: string }>();
const { t } = useI18n();
</script>

<template>
  <div
    class="article-search"
    data-part="articles-search"
  >
    <UiIcon
      class="article-search__icon"
      name="search"
      :size="18"
    />
    <UiInput
      v-model="query"
      type="search"
      hide-label
      :label="label ?? t('dojo.articles.search')"
      :control-attrs="{ placeholder: placeholder ?? t('dojo.articles.searchPlaceholder') }"
    />
  </div>
</template>

<style scoped>
.article-search {
  position: relative;
  width: 100%;
}

.article-search__icon {
  position: absolute;
  inset-inline-start: var(--space-3);
  inset-block: 0;
  margin-block: auto;
  color: var(--color-ink-muted);
  pointer-events: none;
}

.article-search :deep(.field__control) {
  width: 100%;
  padding-inline-start: calc(var(--space-3) + 18px + var(--space-2));
}
</style>
