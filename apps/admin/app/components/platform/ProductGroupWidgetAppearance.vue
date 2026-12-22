<script setup lang="ts">
import { provide } from 'vue';
import type { WidgetAppearanceOptions } from '@tasuke/sdk';
import type { WidgetAppearanceView } from '../../utils/widget-appearance';
import { CONFIG_PAGE_ACTIONS } from '../config/config-page-actions';
import WidgetAppearancePanel from '../config/WidgetAppearancePanel.vue';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';

type Theme = 'light' | 'dark';

/**
 * The widget appearance of a group (ADR-0116 §5): its own options and logos over the organization's, with the product editor (ADR-0107 §21, §22) and its contrast warnings (ADR-0119).
 * It sits in a section of the group's page, so its «Guardar cambios» stays in the section (an empty target keeps `ConfigPageAction` in place) instead of the page header,
 * which is not about it. A failed read is said here, with its retry, and the rest of the page stays usable; nothing shows while it is being read.
 */
defineProps<{
  groupId: string;
  groupName: string;
  view: WidgetAppearanceView | null | undefined;
  /** The code of a failed read of the appearance, when it failed. */
  error?: string;
  retry: () => unknown;
  save: (body: WidgetAppearanceOptions) => Promise<WidgetAppearanceView>;
  uploadLogo: (theme: Theme, file: File) => Promise<WidgetAppearanceView>;
  removeLogo: (theme: Theme) => Promise<WidgetAppearanceView>;
  logoUrl: (theme: Theme, ref: string) => string;
}>();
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
    <UiState
      v-if="error !== undefined"
      kind="error"
      :code="error"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="appearance-retry"
          @click="retry()"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <WidgetAppearancePanel
      v-else-if="view"
      :subject="`group:${groupId}`"
      brand-page="/platform/brand"
      :product-name="groupName"
      :view="view"
      :logo-url="logoUrl"
      :save="save"
      :upload-logo="uploadLogo"
      :remove-logo="removeLogo"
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
