<script setup lang="ts">
import { computed } from 'vue';
import type { OrganizationCustomFieldCatalog } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import FormPanel from '../../components/config/FormPanel.vue';
import { useCustomFieldCatalog } from '../../composables/useCustomFieldCatalog';
import { problemCode } from '../../utils/problem';

/** ADR-0118 §9: «Formulario», everything that decides what the customer sees in the widget's form, on one page of the product's tickets section. */
const { t } = useI18n();
const api = useApi();
const { productId: workspaceProduct, agent } = useWorkspace();
const fields = useCustomFieldCatalog(workspaceProduct);
// A write may change the organization's fields too (ADR-0120 §5: a promotion), so they are read again with the catalog.
const { productId, productName, administers, directory, state: screenState, code: screenCode, retry: retryScreen, submit } = useConfigScreen({
  alsoRefresh: () => Promise.all([fields.refresh(), organization.refresh()]),
});
/**
 * ADR-0120 §2, §12: the fields of the organization the product may use, read by its administrator. Without them the page still works, with no field to add from the
 * organization. The organization's page is linked only for its administrator, who is the one who may open it.
 */
const organization = useAsyncData('organization-custom-fields', () => (administers.value ? api<OrganizationCustomFieldCatalog>('/api/organization/custom-fields') : Promise.resolve(null)), { watch: [administers] });
const organizationFields = computed(() => (organization.error.value ? undefined : (organization.data.value ?? undefined)));
const organizationPage = computed(() => (agent.value?.platformAdmin === true ? '/platform/organization-fields' : undefined));
/** ADR-0120 §5, §6: passing a field of the product to the organization is the organization administrator's; the API still decides. */
const canPromote = computed(() => agent.value?.platformAdmin === true);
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
      :organization-fields="organizationFields"
      :organization-page="organizationPage"
      :can-promote="canPromote"
    />
  </ConfigPage>
</template>
