<script setup lang="ts">
/** DESIGN.md, «An editor of Dojo»: what of an article is in sight: what is written, what the customer reads, and, where they have no room at the side, its details. */
import type { ArticleEditorView } from '../../utils/articles';
import UiIcon from '../ui/UiIcon.vue';

defineProps<{ views: readonly ArticleEditorView[]; modelValue: ArticleEditorView }>();
const emit = defineEmits<{ 'update:modelValue': [view: ArticleEditorView] }>();
const { t } = useI18n();
const WORDS = { write: 'dojo.article.view.write', read: 'dojo.article.view.read', details: 'dojo.article.tabs.details' } as const;
</script>

<template>
  <div
    class="switch"
    role="group"
    :aria-label="t('dojo.article.view.label')"
  >
    <button
      v-for="view in views"
      :key="view"
      type="button"
      class="switch__view"
      :aria-pressed="view === modelValue ? 'true' : 'false'"
      :data-part="`article-view-${view}`"
      @click="emit('update:modelValue', view)"
    >
      <UiIcon
        v-if="view !== 'details'"
        class="switch__icon"
        :name="view === 'write' ? 'edit' : 'eye'"
        :size="16"
      />
      {{ t(WORDS[view]) }}
    </button>
  </div>
</template>

<style scoped>
.switch {
  display: inline-flex;
  max-inline-size: 100%;
  padding: 2px;
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.switch__view {
  display: inline-flex;
  flex: 1 1 auto;
  gap: var(--space-2);
  align-items: center;
  justify-content: center;
  min-height: var(--tap);
  padding: 0 var(--space-3);
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--color-ink-muted);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.switch__view[aria-pressed='true'] {
  color: var(--color-ink);
  background: var(--color-surface);
  box-shadow: var(--shadow-raised);
}

/* Three views share a phone: their words come first. */
@media (max-width: 47.99rem) {
  .switch__icon {
    display: none;
  }
}
</style>
