<script setup lang="ts">
import { useTemplateRef } from 'vue';
import type { KnowledgeSettings } from '@tasuke/sdk';
import type { SubmitAction } from '../../composables/useDialogAction';
import SwitchSetting from './SwitchSetting.vue';

/** ADR-0170 §4, «Sugerencias en el widget» (presentational): off by default in every product. */
defineProps<{ productId: string; productName: string; settings: KnowledgeSettings; submit: SubmitAction }>();
const { t } = useI18n();
const setting = useTemplateRef<{ open: () => void }>('setting');
defineExpose({ open: (): void => setting.value?.open() });
</script>

<template>
  <SwitchSetting
    data-part="article-suggestions"
    ref="setting"
    :title="t('dojo.settings.suggestions.title')"
    :purpose="t('dojo.settings.suggestions.purpose')"
    :state-on="t('dojo.settings.suggestions.state.on')"
    :state-off="t('dojo.settings.suggestions.state.off')"
    :label="t('dojo.settings.suggestions.label')"
    :hint="t('dojo.settings.suggestions.hint', { product: productName })"
    :on="settings.suggestsArticles"
    :change="(suggestsArticles) => ({ kind: 'dojo.suggestions', productId, suggestsArticles })"
    :submit="submit"
  />
</template>
