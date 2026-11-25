<script setup lang="ts">
import ConfigPage from '../../components/config/ConfigPage.vue';
import FormPanel from '../../components/config/FormPanel.vue';
import { useProductFormScreen } from '../../composables/useProductFormScreen';

/** ADR-0118 §9: «Formulario», everything that decides what the customer sees in the widget's form, on one page of the product's tickets section. */
const { t } = useI18n();
const { productId, productName, directory, fields, submit, organizationFields, organizationPage, canPromote, state, code, retry } = useProductFormScreen();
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
      :organization-fields="organizationFields"
      :organization-page="organizationPage"
      :can-promote="canPromote"
    />
  </ConfigPage>
</template>
