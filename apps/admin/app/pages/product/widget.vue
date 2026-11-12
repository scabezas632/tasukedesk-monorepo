<script setup lang="ts">
import ConfigPage from '../../components/config/ConfigPage.vue';

/**
 * ADR-0107 §17: the product «Widget» page. A placeholder so the rail's entry leads to a page while the editor is built (T8c2 of the widget appearance feature
 * replaces it with the options, their inheritance and the preview, from `utils/widget-appearance.ts`).
 */
const { t } = useI18n();
const { productName, state, code, retry } = useConfigScreen();
useHead({ title: () => t('shell.product.widget') });
</script>

<template>
  <ConfigPage section="channels" :title="t('shell.product.widget')" :product-name="productName" :state="state" :code="code" @retry="retry()" />
</template>
