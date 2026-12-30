<script setup lang="ts">
import type { PortalDraft } from '../../../utils/academy-portal';
import ConfigCard from '../../config/ConfigCard.vue';
import WidgetOption from '../../config/WidgetOption.vue';
import UiColorField from '../../ui/UiColorField.vue';

/** ADR-0183 (presentational): the background of the header of the portal, that of the brand (`inherited`) until somebody chooses another. The rest of its look is changed where its owner has it. */
defineProps<{ draft: PortalDraft; inherited: string; error?: string | undefined }>();
const emit = defineEmits<{ change: [changes: Partial<PortalDraft>] }>();
const { t } = useI18n();
</script>

<template>
  <ConfigCard
    :title="t('dojo.portal.header.title')"
    :purpose="t('dojo.portal.header.purpose')"
  >
    <WidgetOption
      option-key="headerColor"
      :label="t('dojo.portal.header.color')"
      :state="draft.headerColor === null ? 'inherited' : 'custom'"
      source="anyBrand"
      :value="inherited"
      :swatch="inherited"
      @customize="emit('change', { headerColor: inherited })"
      @inherit="emit('change', { headerColor: null })"
    >
      <UiColorField
        :label="t('dojo.portal.header.color')"
        :hint="t('dojo.portal.header.colorHint')"
        :model-value="draft.headerColor ?? inherited"
        :error="error"
        @update:model-value="emit('change', { headerColor: $event })"
      />
    </WidgetOption>
  </ConfigCard>
</template>
