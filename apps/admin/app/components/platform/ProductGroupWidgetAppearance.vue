<script setup lang="ts">
import { provide } from 'vue';
import type { WidgetAppearanceOptions } from '@tasuke/sdk';
import type { WidgetAppearanceView } from '../../utils/widget-appearance';
import { CONFIG_PAGE_ACTIONS } from '../config/config-page-actions';
import WidgetAppearancePanel from '../config/WidgetAppearancePanel.vue';

/**
 * The widget appearance of a group (ADR-0116 §5): its own options over the organization's, with the product editor (ADR-0107 §22) and its contrast checks. It sits in a section
 * of the group's page, so its «Guardar cambios» stays in the section (an empty target keeps `ConfigPageAction` in place) instead of the page header, which is not about it. A
 * group has no logos of its own: the API takes none, and it shows the organization's.
 */
defineProps<{ groupId: string; groupName: string; view: WidgetAppearanceView; save: (body: WidgetAppearanceOptions) => Promise<WidgetAppearanceView>; logoUrl: (theme: 'light' | 'dark', ref: string) => string }>();
const { t } = useI18n();
provide(CONFIG_PAGE_ACTIONS, '');
</script>

<template>
  <section
    class="appearance"
    data-part="group-appearance"
    :aria-label="t('platform.productGroups.appearance.title')"
  >
    <h2 class="appearance__title">
      {{ t('platform.productGroups.appearance.title') }}
    </h2>
    <p class="appearance__text">
      {{ t('platform.productGroups.appearance.description') }}
    </p>
    <WidgetAppearancePanel
      :subject="`group:${groupId}`"
      :product-name="groupName"
      :view="view"
      :logo-url="logoUrl"
      :save="save"
    />
  </section>
</template>

<style scoped>
.appearance {
  display: grid;
  gap: var(--space-2);
}

.appearance__title {
  margin: 0;
  font-size: var(--text-lg);
}

.appearance__text {
  margin: 0;
  color: var(--color-ink-muted);
}
</style>
