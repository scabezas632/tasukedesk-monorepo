<script setup lang="ts">
import { computed, useId } from 'vue';
import type { ArticleTab } from '../../utils/articles';
import UiTabs from '../ui/UiTabs.vue';

/**
 * DESIGN.md, «An editor of Dojo»: what is beside an article, in tabs. The details stay, hidden, so that what is chosen in them is never lost; the exam and the activity are there, and asked
 * for, only while their tab is open. With one tab there are none: it is just the details.
 */
const props = defineProps<{ tabs: readonly ArticleTab[]; modelValue: ArticleTab }>();
const emit = defineEmits<{ 'update:modelValue': [tab: ArticleTab] }>();
defineSlots<{ details: () => unknown; exam?: () => unknown; activity?: () => unknown }>();
const { t } = useI18n();
const uid = useId();
const items = computed(() => props.tabs.map((id) => ({ id, label: t(`dojo.article.tabs.${id}`) })));
const open = computed((): ArticleTab => (props.tabs.includes(props.modelValue) ? props.modelValue : 'details'));
const select = (id: string): void => emit('update:modelValue', props.tabs.find((tab) => tab === id) ?? 'details');
</script>

<template>
  <div class="about">
    <UiTabs
      v-if="tabs.length > 1"
      :tabs="items"
      :model-value="open"
      :label="t('dojo.article.tabs.label')"
      @update:model-value="select"
    />
    <div
      v-show="open === 'details'"
      :id="`${uid}-details`"
      class="about__panel"
      :role="tabs.length > 1 ? 'tabpanel' : undefined"
      :aria-label="tabs.length > 1 ? t('dojo.article.tabs.details') : undefined"
    >
      <slot name="details" />
    </div>
    <div
      v-if="open === 'exam'"
      class="about__panel"
      role="tabpanel"
      :aria-label="t('dojo.article.tabs.exam')"
    >
      <slot name="exam" />
    </div>
    <div
      v-if="open === 'activity'"
      class="about__panel"
      role="tabpanel"
      :aria-label="t('dojo.article.tabs.activity')"
    >
      <slot name="activity" />
    </div>
  </div>
</template>

<style scoped>
.about,
.about__panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-auto-rows: max-content; /* or the tabs, which scroll sideways, lose their height once what is under them is taller than the window */
  align-content: start;
  min-width: 0;
}

/* Sections of one column, a line between each, not cards of their own. */
.about__panel > :deep(*) {
  padding: var(--space-4) 0;
  background: transparent;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}

.about__panel > :deep(* + *) {
  border-block-start: 1px solid var(--color-line);
}

/* Beside the sheet it stays in sight while a long text goes by. */
@container editor-frame (min-width: 60rem) {
  .about {
    position: sticky;
    inset-block-start: var(--editor-stick, 0px);
    max-block-size: calc(100vh - var(--editor-stick, 0px));
    overflow-y: auto;
  }
}
</style>
