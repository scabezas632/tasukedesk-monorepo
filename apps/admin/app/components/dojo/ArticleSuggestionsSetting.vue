<script setup lang="ts">
import type { KnowledgeSettings } from '@tasuke/sdk';
import type { SubmitAction } from '../../composables/useDialogAction';
import SwitchSetting from './SwitchSetting.vue';

/** ADR-0170 §4, «Sugerir artículos en el widget» (presentational): off by default in every product. */
defineProps<{ productId: string; productName: string; settings: KnowledgeSettings; submit: SubmitAction }>();
const { t } = useI18n();
</script>

<template>
  <SwitchSetting
    name="article-suggestions"
    :title="t('dojo.settings.suggestions.title')"
    :label="t('dojo.settings.suggestions.label')"
    :hint="t('dojo.settings.suggestions.hint', { product: productName })"
    :on="settings.suggestsArticles"
    :change="(suggestsArticles) => ({ kind: 'dojo.suggestions', productId, suggestsArticles })"
    :submit="submit"
  />
</template>
