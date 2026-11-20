<script setup lang="ts">
import { computed } from 'vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import FormPanel from '../../components/config/FormPanel.vue';
import { useCustomFieldCatalog } from '../../composables/useCustomFieldCatalog';
import { problemCode } from '../../utils/problem';

/** ADR-0118 §9: «Formulario», everything that decides what the customer sees in the widget's form, on one page of the product's tickets section. */
const { t } = useI18n();
const { productId: workspaceProduct } = useWorkspace();
const fields = useCustomFieldCatalog(workspaceProduct);
const { productId, productName, directory, state: screenState, code: screenCode, retry: retryScreen, submit } = useConfigScreen({ alsoRefresh: () => fields.refresh() });
/** The screen waits for the catalog too, and a catalog that could not be read is the screen's error, with its retry. */
const state = computed(() => {
  if (screenState.value !== 'ready') return screenState.value;
  if (fields.error.value !== undefined && fields.error.value !== null) return 'error';
  return fields.ready.value ? 'ready' : 'loading';
});
const code = computed(() => screenCode.value ?? (fields.error.value === undefined || fields.error.value === null ? undefined : problemCode(fields.error.value)));
const retry = (): Promise<unknown> => Promise.all([retryScreen(), fields.refresh()]);
useHead({ title: () => t('config.formFields.title') });
</script>

<template>
  <ConfigPage
    section="tickets"
    :title="t('config.formFields.title')"
    :description="t('config.formFields.description')"
    :product-name="productName"
    :state="state"
    :code="code"
    @retry="retry"
  >
    <FormPanel
      v-if="productId && fields.catalog.value"
      :product-id="productId"
      :catalog="fields.catalog.value"
      :topics="directory.topics"
      :submit="submit"
    />
  </ConfigPage>
</template>
